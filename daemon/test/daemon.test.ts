// 常駐の依頼の処理（偽のハブと偽のエージェント）：順番・中止・再接続と、返す回答。

import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LIMITS, utf8Length } from '../../shared/protocol.ts';
import { MACHINE } from './fake-hub.ts';
import { makeWorld, type World, worldHelpers } from './harness.ts';

describe('daemon', () => {
  let world: World;
  beforeEach(async () => {
    world = await makeWorld();
  });
  afterEach(async () => {
    await world.close();
  });

  const { done, methods } = worldHelpers(() => world);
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

  it('does not run a request when the started record cannot be written', async () => {
    await world.project('api');
    await world.daemon();
    // 置き換える先がフォルダなら、書けない
    mkdirSync(join(world.state, 'started.json'));
    const message = world.hub.deliver({ to: `${MACHINE}/api` });
    expect(await done(message.id)).toMatchObject({ ok: false, body: '始めた記録を書けないので、実行しませんでした' });
    expect(methods('session/prompt')).toHaveLength(0);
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
});
