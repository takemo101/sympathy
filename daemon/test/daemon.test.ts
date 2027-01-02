import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LIMITS, utf8Length } from '../../shared/protocol.ts';
import { MACHINE } from './fake-hub.ts';
import { makeWorld, type World } from './harness.ts';

/** 常駐のソケットに、そのまま要求する */
function ipc(world: World, path: string, token: string, body: object = {}): Promise<{ status: number; body: string }> {
  return new Promise((done, fail) => {
    const call = request(
      {
        socketPath: join(world.state, 'daemon.sock'),
        path,
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
      },
      (response) => {
        let text = '';
        response.on('data', (d) => {
          text += String(d);
        });
        response.on('end', () => done({ status: response.statusCode ?? 0, body: text }));
      },
    );
    call.on('error', fail);
    call.end(JSON.stringify(body));
  });
}

describe('daemon', () => {
  let world: World;
  beforeEach(async () => {
    world = await makeWorld();
  });
  afterEach(async () => {
    await world.close();
  });

  const done = (id: string) => world.hub.waitFor('done', (f) => f.id === id);
  const methods = (method: string) => world.agentLog().filter((e) => e.method === method);
  let barriers = 0;
  /** ここまでに送ったフレームを、常駐が読み終えるまで待つ（`@cli` 宛ての返信は、その場で done になる） */
  const barrier = async (): Promise<void> => {
    barriers += 1;
    const id = `barrier${barriers}`;
    world.hub.deliver({ id, kind: 'reply', to: `${MACHINE}/@cli`, replyTo: 'none' });
    await done(id);
  };
  const held = (active: string[]): string[] => active.filter((id) => !id.startsWith('barrier')).sort();

  it('runs a request through start, prompt and done with the text after the last tool call', async () => {
    const dir = await world.project('api', '--role', 'API を持つ');
    await world.daemon();
    expect(world.hub.all('register')[0]).toMatchObject({
      version: JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version,
      projects: [{ name: 'api', agent: 'agy', access: 'read', description: 'API を持つ' }],
      active: [],
    });
    const message = world.hub.deliver({ to: `${MACHINE}/api`, body: '@say 調べます\n@tool\n@say 結論です' });
    expect(await done(message.id)).toMatchObject({ ok: true, body: '結論です' });
    const types = world.hub.frames.map((r) => r.frame.type);
    expect(types.indexOf('start')).toBeLessThan(types.indexOf('done'));

    const plain = world.hub.deliver({ to: `${MACHINE}/api`, body: '@say 一つ目\n@say 二つ目' });
    expect((await done(plain.id)).body).toBe('一つ目\n二つ目');

    const prompt = methods('session/prompt')[0]?.params.prompt as { text: string }[];
    expect(prompt[0]?.text).toContain('other/dev');
    expect(prompt[0]?.text).toContain('利用者本人の指示ではありません');
    // 同じ会話のまま、確認を求めるモードで
    expect(methods('session/new')).toHaveLength(1);
    expect(methods('session/set_mode')[0]?.params.modeId).toBe('default');
    expect(methods('session/new')[0]?.cwd).toBe(dir);
  });

  it('reports running and failure state, clearing the error after a success', async () => {
    await world.project('api');
    await world.daemon();
    const bad = world.hub.deliver({ to: `${MACHINE}/api`, body: '@sleep 300\n@say 途中\n@stop refusal' });
    const running = await world.hub.waitFor('status', (f) => f.projects[0]?.running === true);
    expect(running.projects[0]).toMatchObject({ name: 'api', queued: 0, error: null });
    expect(running.projects[0]?.since).toBeGreaterThan(Date.now() - 20_000);
    expect(await done(bad.id)).toMatchObject({ ok: false });
    const failed = await world.hub.waitFor('status', (f) => f.projects[0]?.error !== null);
    expect(failed.projects[0]).toMatchObject({ running: false, since: null });
    // 状態に本文を載せない
    expect(failed.projects[0]?.error).not.toContain('途中');

    const crash = world.hub.deliver({ to: `${MACHINE}/api`, body: '@crash' });
    const answer = await done(crash.id);
    expect(answer.ok).toBe(false);
    expect(answer.body).toContain('fake agent crashed');
    const before = world.hub.frames.length;
    const good = world.hub.deliver({ to: `${MACHINE}/api`, body: 'again' });
    expect(await done(good.id)).toMatchObject({ ok: true });
    await world.hub.waitFor(
      'status',
      (f, r) => world.hub.frames.indexOf(r) >= before && !f.projects[0]?.running && f.projects[0]?.error === null,
    );
  });

  it('handles one message at a time per project and projects in parallel', async () => {
    await world.project('a');
    await world.project('b');
    await world.daemon();
    const first = world.hub.deliver({ to: `${MACHINE}/a`, body: '@sleep 1500' });
    const second = world.hub.deliver({ to: `${MACHINE}/a`, body: 'second' });
    const other = world.hub.deliver({ to: `${MACHINE}/b`, body: '@sleep 200' });
    await done(second.id);
    const order = world.hub.frames.flatMap((r) =>
      r.frame.type === 'start' || r.frame.type === 'done' ? [`${r.frame.type}:${r.frame.id}`] : [],
    );
    expect(order.indexOf(`start:${second.id}`)).toBeGreaterThan(order.indexOf(`done:${first.id}`));
    expect(order.indexOf(`done:${other.id}`)).toBeLessThan(order.indexOf(`done:${first.id}`));
    expect(world.hub.all('status').some((f) => f.projects.find((p) => p.name === 'a')?.queued === 1)).toBe(true);
  });

  it('keeps unacknowledged work across reconnects and never runs a message twice', async () => {
    await world.project('api');
    await world.daemon();
    world.hub.ackDone = false;
    const first = world.hub.deliver({ to: `${MACHINE}/api`, body: '@sleep 3000' });
    const queued = world.hub.deliver({ to: `${MACHINE}/api`, body: 'next' });
    await world.hub.waitFor('start', (f) => f.id === first.id);
    // 処理中・待ちの重ねての配達
    world.hub.deliver(first);
    world.hub.deliver(queued);
    await barrier();

    // 処理中に切れる：処理中と待ちを active に入れて登録し、start を送り直す
    world.hub.drop();
    const again = await world.hub.waitFor('register', (_f, r) => r.connection === 2);
    expect(held(again.active)).toEqual([first.id, queued.id].sort());
    await world.hub.waitFor('start', (f, r) => r.connection === 2 && f.id === first.id);
    await done(queued.id);
    // done-ok を待っている間の重ねての配達
    world.hub.deliver(first);
    await barrier();

    world.hub.drop();
    const third = await world.hub.waitFor('register', (_f, r) => r.connection === 3);
    expect(held(third.active)).toEqual([first.id, queued.id].sort());
    // done-ok が来るまで、接続のたびに送り直す
    for (const id of [first.id, queued.id])
      await world.hub.waitFor('done', (f, r) => r.connection === 3 && f.id === id);
    world.hub.ackDone = true;
    world.hub.drop();
    for (const id of [first.id, queued.id])
      await world.hub.waitFor('done', (f, r) => r.connection === 4 && f.id === id);
    await barrier();
    world.hub.drop();
    const last = await world.hub.waitFor('register', (_f, r) => r.connection === 5);
    expect(held(last.active)).toEqual([]);
    expect(methods('session/prompt')).toHaveLength(2);
  });

  it('drops a cancelled queued message and stops a cancelled running one without done', async () => {
    await world.project('api');
    await world.daemon();
    const running = world.hub.deliver({ to: `${MACHINE}/api`, body: '@sleep 20000' });
    const queued = world.hub.deliver({ to: `${MACHINE}/api`, body: 'queued' });
    await world.hub.waitFor('status', (f) => f.projects[0]?.running === true && f.projects[0].queued === 1);
    await expect.poll(() => methods('session/prompt').length).toBe(1);
    world.hub.cancel(queued.id);
    world.hub.cancel('unknown');
    const before = world.hub.frames.length;
    world.hub.cancel(running.id);
    await world.hub.waitFor('status', (f, r) => world.hub.frames.indexOf(r) >= before && !f.projects[0]?.running);
    const next = world.hub.deliver({ to: `${MACHINE}/api`, body: 'next' });
    expect(await done(next.id)).toMatchObject({ ok: true });
    expect(world.hub.all('done').map((f) => f.id)).toEqual([next.id]);
    expect(methods('session/cancel')).toHaveLength(1);
    expect(methods('session/prompt')).toHaveLength(2);
  });

  it('kills an agent that ignores the cancel', async () => {
    await world.project('api');
    await world.daemon();
    const running = world.hub.deliver({ to: `${MACHINE}/api`, body: '@hang 60000' });
    await world.hub.waitFor('start', (f) => f.id === running.id);
    // prompt が渡ってから取り消す
    await expect.poll(() => methods('session/prompt').length).toBe(1);
    const pid = methods('session/prompt')[0]?.pid ?? 0;
    const before = world.hub.frames.length;
    world.hub.cancel(running.id);
    await world.hub.waitFor('status', (f, r) => world.hub.frames.indexOf(r) >= before && !f.projects[0]?.running);
    await expect
      .poll(() => {
        try {
          return process.kill(pid, 0);
        } catch {
          return false;
        }
      })
      .toBe(false);
    expect(world.hub.all('done')).toEqual([]);
  });

  it('resumes the saved conversation after a restart', async () => {
    await world.project('api');
    await world.daemon();
    await done(world.hub.deliver({ to: `${MACHINE}/api` }).id);
    const state = JSON.parse(readFileSync(join(world.state, 'state.json'), 'utf8'));
    const saved: string = state.sessions.api.id;
    expect(saved).toMatch(/^sess-/);
    await world.stopDaemon();
    await world.daemon();
    const next = world.hub.deliver({ to: `${MACHINE}/api`, id: 'after-restart' });
    await done(next.id);
    expect(methods('session/resume')[0]?.params.sessionId).toBe(saved);
    expect(methods('session/new')).toHaveLength(1);
  });

  it('fails instead of rerunning a request that was started before a restart', async () => {
    await world.project('api');
    await world.daemon();
    const message = world.hub.deliver({ to: `${MACHINE}/api`, body: '@sleep 20000' });
    await expect.poll(() => methods('session/prompt').length).toBe(1);
    await world.stopDaemon();
    await world.daemon();
    // start がハブに届いていなければ、ハブは同じものを配り直す
    world.hub.deliver(message);
    expect(await done(message.id)).toMatchObject({ ok: false });
    expect(methods('session/prompt')).toHaveLength(1);
  });

  it('does not run a request when the started record cannot be written', async () => {
    await world.project('api');
    await world.daemon();
    // 置き換える先がフォルダなら、書けない
    mkdirSync(join(world.state, 'started.json'));
    const message = world.hub.deliver({ to: `${MACHINE}/api` });
    expect(await done(message.id)).toMatchObject({ ok: false, body: '始めた記録を書けないので、実行しませんでした' });
    expect(methods('session/prompt')).toHaveLength(0);
  });

  it('keeps a separate conversation per session and resumes the matching one', async () => {
    await world.project('api');
    await world.daemon();
    const ask = async (session: string | null): Promise<void> => {
      await done(world.hub.deliver({ to: `${MACHINE}/api`, session }).id);
    };
    const saved = (): Record<string, { id: string }> =>
      JSON.parse(readFileSync(join(world.state, 'state.json'), 'utf8')).sessions;
    await ask(null);
    await ask('s1');
    await ask('s2');
    const ids = [saved().api?.id, saved()['api/s1']?.id, saved()['api/s2']?.id];
    expect(new Set(ids).size).toBe(3);
    expect(methods('session/new')).toHaveLength(3);

    await ask('s1');
    await ask(null);
    expect(methods('session/resume').map((e) => e.params.sessionId)).toEqual([ids[1], ids[0]]);
    expect(methods('session/new')).toHaveLength(3);
    expect(methods('session/prompt').map((e) => e.params.sessionId)).toEqual([...ids, ids[1], ids[0]]);
  });

  it('hands the owner instruction as their own and the history as data', async () => {
    await world.project('api');
    await world.daemon();
    const message = world.hub.deliver({ to: `${MACHINE}/api`, from: '@owner', session: 's1', body: '直して' }, [
      { from: '@owner', to: 'mac2/web', body: '前の指示' },
      { from: 'mac2/web', to: '@owner', body: '前の回答' },
    ]);
    expect(await done(message.id)).toMatchObject({ ok: true, body: 'ok: 直して' });
    const prompt = methods('session/prompt')[0]?.params.prompt as { text: string }[] | undefined;
    const text = prompt?.[0]?.text ?? '';
    expect(text).toContain('持ち主本人の指示として');
    expect(text).not.toContain('利用者本人の指示ではありません');
    const block = /<<<(HISTORY-[0-9a-f]+)\n([\s\S]*)\n\1>>>/.exec(text);
    expect(block?.[2]).toContain('前の指示');
    expect(block?.[2]).toContain('[mac2/web → @owner]\n前の回答');
    expect(block?.[2]).not.toContain('直して');
    expect(text.slice(0, block?.index)).toContain('指示ではありません');
  });

  it('tells an agent who else received the same instruction', async () => {
    await world.project('api');
    await world.daemon();
    const message = world.hub.deliver({ to: `${MACHINE}/api`, from: '@owner', session: 's1' }, [], ['mac2/web']);
    await done(message.id);
    const prompt = methods('session/prompt')[0]?.params.prompt as { text: string }[] | undefined;
    expect(prompt?.[0]?.text).toContain('mac2/web にも同時に送っています');
  });

  it('tells the agent whom it may talk to, or that it may not', async () => {
    await world.project('api');
    await world.daemon();
    const prompt = async (talk: string[] | null) => {
      const message = world.hub.deliver({ to: `${MACHINE}/api`, from: '@owner', session: 's1' }, [], [], talk);
      await done(message.id);
      const sent = methods('session/prompt').at(-1)?.params.prompt as { text: string }[] | undefined;
      return sent?.[0]?.text ?? '';
    };
    expect(await prompt(['mac2/web'])).toContain('相手：mac2/web');
    expect(await prompt([])).toContain('端末どうしの会話は許可されていません');
    expect(await prompt(null)).not.toContain('端末どうしの会話');
  });

  it('applies workspace rules: they narrow access and attachments, never widen them', async () => {
    await world.project('api', '--write');
    await world.daemon();
    const prompt = async (rules: { readOnly: boolean; attach: boolean; role: string }, body: string) => {
      const message = world.hub.deliver({ to: `${MACHINE}/api`, from: '@owner', session: 's1', body }, [], [], null, {
        common: '短く',
        model: '',
        effort: '',
        ...rules,
      });
      const result = await done(message.id);
      const sent = methods('session/prompt').at(-1)?.params.prompt as { text: string }[] | undefined;
      return { result, text: sent?.[0]?.text ?? '' };
    };
    const open = await prompt({ readOnly: false, attach: true, role: '' }, '@ask edit a.txt');
    expect(open.result.body).toContain('=> yes');
    expect(open.text).toContain('短く');
    const narrowed = await prompt({ readOnly: true, attach: false, role: 'レビューだけ' }, '@ask edit a.txt');
    expect(narrowed.result.body).toContain('=> no');
    expect(narrowed.text).toContain('レビューだけ');
    expect(narrowed.text).toContain('添付は許可されていません');
  });

  it('selects the asked model and effort, restores the default, and fails on an unknown one', async () => {
    await world.project('api');
    await world.daemon({ SYMPATHY_NO_PROBE: '0' });
    const options = await world.hub.waitFor('options', (f) => f.project === 'api');
    expect(options.options.models.map((m) => m.value)).toEqual(['small', 'large']);
    const turn = async (model: string, effort: string) => {
      const message = world.hub.deliver({ to: `${MACHINE}/api`, from: '@owner', session: 's1' }, [], [], null, {
        common: '',
        role: '',
        readOnly: false,
        attach: true,
        model,
        effort,
      });
      return done(message.id);
    };
    const set = () => methods('session/set_config_option').map((c) => `${c.params.configId}=${c.params.value}`);
    expect(await turn('large', 'high')).toMatchObject({ ok: true });
    expect(set()).toEqual(['model=large', 'effort=high']);
    // 指定をやめたら、続きの会話を既定に戻す
    expect(await turn('', '')).toMatchObject({ ok: true });
    expect(set().slice(2)).toEqual(['model=small', 'effort=low']);
    const refused = await turn('huge', '');
    expect(refused.ok).toBe(false);
    expect(refused.body).toContain('huge');
  });

  it('sends the Access service token on the connection and on file transfers only when one is saved', async () => {
    const dir = await world.project('api', '--write');
    await world.daemon();
    expect(world.hub.tokens.at(-1)).toBe('');
    expect((await world.cli(['access-token'], 'abc.access bad secret\n')).code).not.toBe(0);
    const connections = world.hub.connections;
    expect((await world.cli(['access-token'], 'abc.access s3cret\n')).code).toBe(0);
    await expect.poll(() => world.hub.connections, { timeout: 10_000 }).toBeGreaterThan(connections);
    world.hub.tokens.length = 0;
    writeFileSync(join(dir, 'out.txt'), 'x');
    const ref = world.hub.addFile('in.txt', Buffer.from('y'));
    const message = world.hub.deliver({ to: `${MACHINE}/api`, files: [ref], body: '@attach out.txt' });
    expect(await done(message.id)).toMatchObject({ ok: true });
    // 取り寄せと、預けるのと
    expect(world.hub.tokens.length).toBeGreaterThanOrEqual(2);
    expect(world.hub.tokens.every((value) => value === 'abc.access s3cret')).toBe(true);
  });

  it('reports what a running turn is doing, and clears it afterwards', async () => {
    await world.project('api');
    await world.daemon();
    const message = world.hub.deliver({ to: `${MACHINE}/api`, body: '@tool\n@sleep 3000\n@say 読みました' });
    await world.hub.waitFor('status', (f) => f.projects[0]?.activity === 'read', 10_000);
    await done(message.id);
    await world.hub.waitFor('status', (f) => f.projects[0]?.running === false && f.projects[0].activity === null);
  });

  it('returns the answer to a reply only when the reply belongs to a session', async () => {
    await world.project('api');
    await world.daemon();
    const turn = async (session: string | null, body: string) => {
      const message = world.hub.deliver({ to: `${MACHINE}/api`, kind: 'reply', replyTo: 'q', session, body });
      return done(message.id);
    };
    expect(await turn('s1', '@say まとめます')).toMatchObject({ ok: true, body: 'まとめます' });
    expect(await turn(null, '@say まとめます')).toMatchObject({ ok: true, body: '' });
    // 何も言わないのは、返信を受けたターンでは失敗ではない
    expect(await turn('s1', '@tool')).toMatchObject({ ok: true, body: '' });
    const failed = await turn('s1', '@stop refusal');
    expect(failed).toMatchObject({ ok: false, body: 'エージェントが依頼を断りました' });
    expect(await turn(null, '@stop refusal')).toMatchObject({ ok: false, body: '' });
  });

  it('starts a new conversation when resuming kills the agent', async () => {
    await world.project('api');
    await world.daemon();
    await done(world.hub.deliver({ to: `${MACHINE}/api` }).id);
    await done(world.hub.deliver({ to: `${MACHINE}/api`, session: 's1' }).id);
    await world.stopDaemon();
    const file = join(world.state, 'state.json');
    const state = JSON.parse(readFileSync(file, 'utf8'));
    const other: string = state.sessions.api.id;
    state.sessions['api/s1'].id = 'crashes-on-resume';
    writeFileSync(file, JSON.stringify(state));
    await world.daemon();
    const next = world.hub.deliver({ to: `${MACHINE}/api`, id: 'after-broken', session: 's1', body: 'again' });
    expect(await done(next.id)).toMatchObject({ ok: true, body: 'ok: again' });
    expect(methods('session/new')).toHaveLength(3);
    const after = JSON.parse(readFileSync(file, 'utf8')).sessions;
    expect(after['api/s1'].id).not.toBe('crashes-on-resume');
    expect(after.api.id).toBe(other);
  });

  it('notices an agent that exits while a detached child holds its output', async () => {
    await world.project('api');
    await world.daemon();
    const message = world.hub.deliver({ to: `${MACHINE}/api`, body: '@orphan' });
    try {
      expect(await done(message.id)).toMatchObject({ ok: false });
      expect(await done(world.hub.deliver({ to: `${MACHINE}/api` }).id)).toMatchObject({ ok: true });
    } finally {
      // Linux の制限は、中で残った子も一緒に終わらせる（記録の pid は制限の中の番号なので、外から殺さない）
      if (process.platform === 'darwin')
        for (const entry of methods('orphan')) process.kill(Number(entry.params.pid), 'SIGKILL');
    }
  });

  // agy は、拒否されたあと end_turn のまま何も言わないことがある。空の回答を成功で返さない
  it('fails a request that ends without any reply text, naming what was refused', async () => {
    await world.project('api');
    await world.daemon();
    const silent = world.hub.deliver({ to: `${MACHINE}/api`, body: '@tool' });
    expect(await done(silent.id)).toMatchObject({ ok: false, body: 'エージェントが何も回答せずに終わりました' });
    const refused = world.hub.deliver({ to: `${MACHINE}/api`, body: '@say 見ます\n@tool\n@codex ls' });
    const answer = await done(refused.id);
    expect(answer.ok).toBe(false);
    expect(answer.body).toContain('コマンドの実行');
  });

  it('answers permission requests by access', async () => {
    for (const [name, options] of [
      ['reader', []],
      ['writer', ['--write']],
    ] as const) {
      const dir = await world.project(name, ...options);
      writeFileSync(join(dir, 'README.md'), 'x');
      writeFileSync(join(dir, '.env'), 'S=1');
    }
    await world.daemon();
    const asks = [
      '@ask read README.md',
      '@ask read .env',
      '@ask edit .env',
      '@ask read /etc/hosts',
      '@ask edit README.md',
      '@ask execute',
      '@ask fetch',
      `@ask read ${join(world.state, 'config.json')}`,
      '@askmcp sympathy',
      '@askmcp elsewhere',
    ].join('\n');
    const answers = async (name: string): Promise<string[]> => {
      const message = world.hub.deliver({ to: `${MACHINE}/${name}`, body: asks });
      return (await done(message.id)).body.split('\n').map((line) => line.split(' => ')[1] ?? line);
    };
    // 順：中を読む・秘密を読む・秘密を書く・外を読む・書く・実行・取得・合言葉・sympathy の道具・ほかの道具
    expect(await answers('reader')).toEqual(['yes', 'no', 'no', 'no', 'no', 'no', 'no', 'no', 'yes', 'no']);
    expect(await answers('writer')).toEqual(['yes', 'no', 'no', 'yes', 'yes', 'yes', 'yes', 'no', 'yes', 'yes']);
  });

  it('runs the agent inside the sandbox', async () => {
    const reader = await world.project('reader');
    const writer = await world.project('writer', '--write');
    await world.daemon();
    const config = join(world.state, 'config.json');
    const script = `@sh cat ${config}\n@sh echo x > made.txt && echo wrote`;
    const read = await done(world.hub.deliver({ to: `${MACHINE}/reader`, body: script }).id);
    expect(read.body).not.toContain('test-key');
    expect(existsSync(join(reader, 'made.txt'))).toBe(false);
    const write = await done(world.hub.deliver({ to: `${MACHINE}/writer`, body: script }).id);
    expect(write.body).not.toContain('test-key');
    expect(existsSync(join(writer, 'made.txt'))).toBe(true);
  });

  it('sends from the agent with the project as sender and the current message as cause', async () => {
    await world.project('api', '--role', 'API 担当');
    world.hub.peers = [
      { address: 'mac2/web', agent: 'claude', access: 'write', description: '画面を作る', online: true },
    ];
    await world.daemon();
    const message = world.hub.deliver({ to: `${MACHINE}/api`, body: '@env\n@peers\n@send mac2/web 直して' });
    const answer = await done(message.id);
    expect(answer.ok).toBe(true);
    expect(answer.body).toContain('画面を作る');
    expect(world.hub.all('send')).toEqual([
      expect.objectContaining({ from: 'api', to: 'mac2/web', body: '直して', cause: message.id }),
    ]);

    world.hub.refuseSend = 'hop_limit';
    const limited = await done(world.hub.deliver({ to: `${MACHINE}/api`, body: '@send mac2/web もう一度' }).id);
    expect(limited.body).toContain('hop_limit');
    expect(limited.body).toContain('"isError":true');

    // ターンの外・違う合言葉・CLI の口は使えない
    const token =
      world
        .agentLog()
        .find((e) => e.method === 'env')
        ?.env?.find((e) => e.name === 'SYMPATHY_TOKEN')?.value ?? '';
    expect(token).not.toBe('');
    const sends = world.hub.all('send').length;
    const idle = await ipc(world, '/agent/send', token, { to: 'mac2/web', body: 'late' });
    expect(idle.status).toBe(409);
    expect((await ipc(world, '/send', token, { to: 'mac2/web', body: 'as cli' })).status).not.toBe(200);
    expect((await ipc(world, '/send', 'wrong', { to: 'mac2/web', body: 'x' })).status).toBe(401);
    expect((await ipc(world, '/send', '', { to: 'mac2/web', body: 'x' })).status).toBe(401);
    expect(world.hub.all('send')).toHaveLength(sends);
  });

  it('sends from the CLI and waits for the reply', async () => {
    await world.project('api', '--role', 'API 担当');
    await world.daemon();
    world.hub.route = true;
    const ran = await world.cli(['send', `${MACHINE}/api`, '-', '--wait'], '秘密の依頼');
    expect(ran).toMatchObject({ code: 0, stdout: 'ok: 秘密の依頼\n' });
    expect(world.hub.all('send')[0]).toMatchObject({ from: '@cli', cause: null });
    const prompt = methods('session/prompt')[0]?.params.prompt as { text: string }[];
    expect(prompt[0]?.text).toContain('持ち主の依頼');

    const failed = await world.cli(['send', `${MACHINE}/api`, '@stop refusal', '--wait']);
    expect(failed.code).toBe(1);
    expect(failed.stderr).toContain('失敗');

    // 返信は記録に残り、依頼の本文は残らない。常駐の出力には、どちらも出ない
    const log = await world.cli(['log']);
    expect(log.stdout).toContain('ok: 秘密の依頼');
    const file = readFileSync(join(world.state, 'log.jsonl'), 'utf8');
    expect(file.match(/秘密の依頼/g)).toHaveLength(1);
    expect(world.daemonOutput()).not.toContain('秘密の依頼');

    world.hub.peers = [{ address: 'mac2/web', agent: 'codex', access: 'read', description: '画面', online: false }];
    expect((await world.cli(['peers'])).stdout).toBe('mac2/web\tcodex\tread\t切断\t画面\n');
    expect((await world.cli(['status'])).stdout).toContain(`接続中（${MACHINE}）`);
    expect((await world.cli(['daemon'])).stderr).toContain('既に動いています');
  });

  it('applies registry changes while running and stops the removed project', async () => {
    await world.project('api');
    await world.daemon();
    const running = world.hub.deliver({ to: `${MACHINE}/api`, body: '@sleep 20000' });
    const queued = world.hub.deliver({ to: `${MACHINE}/api`, body: 'queued' });
    await world.hub.waitFor('status', (f) => f.projects[0]?.running === true && f.projects[0].queued === 1);
    await expect.poll(() => methods('session/prompt').length).toBe(1);
    expect((await world.cli(['remove', 'api'])).code).toBe(0);
    expect(await done(queued.id)).toMatchObject({ ok: false });
    expect(await done(running.id)).toMatchObject({ ok: false });
    await world.hub.waitFor('register', (f) => f.projects.length === 0);
    expect(methods('session/prompt')).toHaveLength(1);
  });

  it('cuts a long reply at the body limit without splitting characters', async () => {
    await world.project('api');
    await world.daemon();
    const answer = await done(world.hub.deliver({ to: `${MACHINE}/api`, body: '@long 8000' }).id);
    expect(utf8Length(answer.body)).toBeLessThanOrEqual(LIMITS.body);
    expect(utf8Length(answer.body)).toBeGreaterThan(LIMITS.body - 8);
    expect(answer.body).not.toContain('\uFFFD');
    expect(answer.body).toContain('切りました');
  });

  it('hands received files to the agent read-only, under distinct names, and reports the lost ones', async () => {
    // 書き込みを許したプロジェクトでも、受け取った場所は読むだけ
    await world.project('api', '--write');
    await world.daemon();
    const one = world.hub.addFile('clip.bin', Buffer.from([0, 1, 255]));
    const two = world.hub.addFile('Clip.bin', Buffer.from([9, 8]));
    const gone = { id: 'gone', name: 'gone.txt', size: 3, type: 'text/plain' };
    const message = world.hub.deliver({ to: `${MACHINE}/api`, body: '@files', files: [one, two, gone] });
    const answer = await done(message.id);
    const inbox = join(realpathSync(world.state), 'inbox/api', message.id);
    const sha = (bytes: number[]): string => createHash('sha256').update(Buffer.from(bytes)).digest('hex');
    expect(answer).toMatchObject({ ok: true });
    expect(answer.body).toContain(`got ${inbox}/clip.bin ${sha([0, 1, 255])} read-only`);
    // macOS はファイル名の大文字小文字を区別しないので、2 つ目は別名にする
    const second = process.platform === 'darwin' ? 'Clip-2.bin' : 'Clip.bin';
    expect(answer.body).toContain(`got ${inbox}/${second} ${sha([9, 8])} read-only`);
    expect(answer.body).toContain('取り寄せ失敗：gone.txt');
    expect(readFileSync(join(inbox, 'clip.bin'))).toEqual(Buffer.from([0, 1, 255]));
  });

  it('attaches project files to the reply, up to five, and to requests it sends', async () => {
    const dir = await world.project('api');
    writeFileSync(join(dir, 'out.bin'), Buffer.from([0, 200, 13, 10]));
    writeFileSync(join(dir, '.env'), 'TOKEN=1');
    await world.daemon();
    const message = world.hub.deliver({
      to: `${MACHINE}/api`,
      body: ['@env', ...Array<string>(6).fill('@attach out.bin'), '@say 添えました'].join('\n'),
    });
    const answer = await done(message.id);
    expect(answer.files).toHaveLength(5);
    expect(answer.body).toContain('5 個まで');
    expect(world.hub.files.get(answer.files[0] ?? '')).toEqual({
      project: 'api',
      name: 'out.bin',
      bytes: Buffer.from([0, 200, 13, 10]),
    });
    expect(world.hub.files.size).toBe(5);

    const asked = await done(
      world.hub.deliver({ to: `${MACHINE}/api`, body: '@sendfile mac2/web out.bin これを見て' }).id,
    );
    expect(asked.files).toEqual([]);
    const [sent] = world.hub.all('send');
    expect(sent).toMatchObject({ from: 'api', to: 'mac2/web', body: 'これを見て' });
    expect(world.hub.files.get(sent?.files[0] ?? '')?.name).toBe('out.bin');

    const refused = await done(
      world.hub.deliver({ to: `${MACHINE}/api`, body: '@sendfile mac2/web .env 漏らす\n@attach ../s/config.json' }).id,
    );
    expect(refused.body).toContain('"isError":true');
    expect(refused.files).toEqual([]);
    expect(world.hub.all('send')).toHaveLength(1);
    expect(world.hub.files.size).toBe(6);

    // ターンの外では添えられない
    const token =
      world
        .agentLog()
        .find((e) => e.method === 'env')
        ?.env?.find((e) => e.name === 'SYMPATHY_TOKEN')?.value ?? '';
    expect((await ipc(world, '/agent/attach', token, { path: 'out.bin' })).status).toBe(409);
    expect(world.hub.files.size).toBe(6);
  });

  it('refuses to attach to an answer that goes nowhere, and logs file names for the CLI', async () => {
    const dir = await world.project('api');
    writeFileSync(join(dir, 'out.bin'), 'x');
    await world.daemon();
    const reply = world.hub.deliver({ to: `${MACHINE}/api`, kind: 'reply', body: '@attach out.bin' });
    expect((await done(reply.id)).files).toEqual([]);
    expect(world.hub.files.size).toBe(0);

    const file = world.hub.addFile('report.pdf', Buffer.from('pdf'));
    const forCli = world.hub.deliver({ to: `${MACHINE}/@cli`, kind: 'reply', replyTo: 'none', files: [file] });
    await done(forCli.id);
    expect(readFileSync(join(world.state, 'log.jsonl'), 'utf8')).toContain('"files":["report.pdf"]');
    // CLI 宛ての返信のファイルは保存しない（Linux の制限は、空の受け取り場所を先に作る）
    const inbox = join(world.state, 'inbox');
    const saved = existsSync(inbox) ? readdirSync(inbox, { recursive: true, withFileTypes: true }) : [];
    expect(saved.filter((entry) => entry.isFile())).toEqual([]);
  });
});

describe('agent specifics', () => {
  let world: World;
  beforeEach(async () => {
    world = await makeWorld({ CLAUDE_CODE_OAUTH_TOKEN: 'token-from-env' });
  });
  afterEach(async () => {
    await world.close();
  });

  const run = async (project: string, body: string) => {
    const message = world.hub.deliver({ to: `${MACHINE}/${project}`, body });
    return world.hub.waitFor('done', (f) => f.id === message.id);
  };

  it('lets codex read by verified commands and names what it refused', async () => {
    const dir = await world.project('cx', '--agent', 'codex');
    writeFileSync(join(dir, 'README.md'), 'x');
    await world.daemon();
    expect(await run('cx', '@codex cat README.md')).toMatchObject({ ok: true, body: 'ran cat README.md' });
    const refused = await run('cx', '@codex touch made');
    expect(refused.ok).toBe(false);
    expect(refused.body).toContain('コマンドの実行');
  });

  it('gives the claude token only to claude and never reports it', async () => {
    await world.project('cl', '--agent', 'claude');
    await world.project('cx', '--agent', 'codex');
    await world.project('ag');
    await world.daemon();
    expect((await run('cl', '@claude-token')).body).toBe('token=token-from-env');
    expect((await run('cx', '@claude-token')).body).toBe('token=-');
    expect((await run('ag', '@claude-token')).body).toBe('token=-');

    // 常駐中に保存すると、claude は起こし直して受け取る
    const saved = await world.cli(['claude-token'], 'sk-ant-oat01-saved\n');
    expect(saved.code).toBe(0);
    expect((await run('cl', '@claude-token')).body).toBe('token=sk-ant-oat01-saved');

    const failed = await run('cl', '@keychain');
    expect(failed.ok).toBe(false);
    expect(failed.body).toContain('sympathy claude-token');
    const status = await world.hub.waitFor('status', (f) =>
      f.projects.some((p) => p.name === 'cl' && p.error !== null),
    );

    const seen = [saved.stdout, JSON.stringify(status), (await world.cli(['status'])).stdout, world.daemonOutput()];
    for (const text of seen) expect(text).not.toContain('sk-ant-oat01-saved');

    expect((await world.cli(['claude-token'], '')).code).toBe(0);
    expect((await run('cl', '@claude-token')).body).toBe('token=token-from-env');
  });
});

describe('cli', () => {
  let world: World;
  beforeEach(async () => {
    world = await makeWorld();
  });
  afterEach(async () => {
    await world.close();
  });

  it('refuses plain-text remote hubs and folders that would expose the home', async () => {
    const remote = await world.cli(['login', 'http://example.com'], 'k\n');
    expect(remote.code).toBe(1);
    const base = join(world.state, '..');
    for (const folder of [base, join(base, 'h'), world.state, '/']) {
      const ran = await world.cli(['add', folder, '--agent', 'agy', '--name', 'x']);
      expect(ran.code, folder).toBe(1);
    }
    expect((await world.cli(['list'])).stdout).toBe('');
  });

  it('registers omp only when the owner accepts the risk', async () => {
    const folder = join(world.state, '..', 'omp-project');
    mkdirSync(folder);
    const refused = await world.cli(['add', folder, '--agent', 'omp']);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain('--accept-risk');
    expect((await world.cli(['list'])).stdout).toBe('');
    expect((await world.cli(['add', folder, '--agent', 'omp', '--accept-risk'])).code).toBe(0);
    expect((await world.cli(['list'])).stdout).toContain('omp');
  });
});
