// 常駐を通した送受信：エージェントと CLI からの送信、ファイルの受け渡し、ハブに付ける Access のトークン。

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MACHINE } from './fake-hub.ts';
import { makeWorld, type World, worldHelpers } from './harness.ts';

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

  const { done, methods } = worldHelpers(() => world);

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
