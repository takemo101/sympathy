// 実物のハブ（workerd）と、コンパイルしたバイナリ 2 台＋偽のエージェントの通し。
// scriptc と workerd の組み合わせでだけ起きる不具合は、偽のハブと Node では見つからない。
// `SYMPATHY_TEST_BIN` がなければ、いまのソースをここでコンパイルする。

import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { connect, createServer, type Socket } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TestHub } from '../../hub/test/support.ts';
import { type Machine, makeMachine } from './harness.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));

interface Proxy {
  readonly url: string;
  cut(): void;
  restore(): void;
  close(): void;
}

/** 間に入る中継：接続を切り、しばらく断れる */
async function startProxy(origin: string): Promise<Proxy> {
  const target = new URL(origin);
  const sockets = new Set<Socket>();
  let refusing = false;
  const server = createServer((client) => {
    if (refusing) {
      client.destroy();
      return;
    }
    const upstream = connect({ host: target.hostname, port: Number(target.port) });
    for (const [from, to] of [
      [client, upstream],
      [upstream, client],
    ] as const) {
      sockets.add(from);
      from.on('error', () => {});
      from.on('close', () => to.destroy());
      from.pipe(to);
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  const destroy = (): void => {
    for (const socket of sockets) socket.destroy();
    sockets.clear();
  };
  return {
    url: `http://127.0.0.1:${address.port}`,
    cut() {
      refusing = true;
      destroy();
    },
    restore() {
      refusing = false;
    },
    close() {
      destroy();
      server.close();
    },
  };
}

describe.skipIf(process.platform !== 'darwin')('compiled daemons against the real hub', () => {
  let built: string | null = null;
  let binary: string;
  let hub: TestHub;
  let proxy: Proxy;
  /** 送る側（mac1/web）。ハブに直接つなぐ */
  let a: Machine;
  /** 受ける側（mac2/api）。中継を通す */
  let b: Machine;
  let aExit: Promise<number | null>;
  let webDir: string;
  let apiDir: string;

  beforeAll(() => {
    if (process.env.SYMPATHY_TEST_BIN) {
      binary = resolve(process.env.SYMPATHY_TEST_BIN);
      return;
    }
    built = mkdtempSync('/tmp/sy-bin-');
    binary = join(built, 'sympathy');
    const result = spawnSync(join(root, 'node_modules/.bin/scriptc'), ['build', 'daemon/src/main.ts', '-o', binary], {
      cwd: root,
      encoding: 'utf8',
    });
    if (result.status !== 0)
      throw new Error(`バイナリを作れません（pnpm run build で確かめてください）\n${result.stdout}${result.stderr}`);
  }, 300_000);
  afterAll(() => {
    if (built !== null) rmSync(built, { recursive: true, force: true });
  });

  const output = async (machine: Machine, args: string[]): Promise<string> => (await machine.cli(args)).stdout;
  const appears = (machine: Machine, args: string[], text: string | RegExp) =>
    expect.poll(() => output(machine, args), { timeout: 20_000, interval: 200 }).toMatch(text);
  const prompts = (machine: Machine) => machine.agentLog().filter((e) => e.method === 'session/prompt');

  beforeEach(async () => {
    hub = await TestHub.start();
    const first = await hub.addMachine();
    const second = await hub.addMachine();
    proxy = await startProxy(hub.origin);
    a = await makeMachine(hub.origin.replace('localhost', '127.0.0.1'), first.key, [binary]);
    b = await makeMachine(proxy.url, second.key, [binary]);
    webDir = await a.project('web');
    apiDir = await b.project('api', '--role', 'API を持つ');
    aExit = a.startDaemon();
    void b.startDaemon();
    await appears(a, ['status'], '接続中（mac1）');
    await appears(b, ['status'], '接続中（mac2）');
  });
  afterEach(async () => {
    await a.close();
    await b.close();
    proxy.close();
    await hub.close();
  });

  it('carries requests and replies between machines, including large bodies', async () => {
    await appears(a, ['peers'], 'mac2/api\tagy\tread\t接続中\tAPI を持つ');
    const long = await a.cli(['send', 'mac2/api', '@long 5000', '--wait']);
    expect(long).toMatchObject({ code: 0, stdout: `${'あ'.repeat(5000)}\n` });
    const big = await a.cli(['send', 'mac2/api', '-', '--wait'], `@say 受けた\n${'"'.repeat(15_000)}`);
    expect(big).toMatchObject({ code: 0, stdout: '受けた\n' });

    // エージェントからエージェントへ：返信は送った側の新しいターンになる
    const asked = await b.cli(['send', 'mac1/web', '@send mac2/api @say pong', '--wait']);
    expect(asked.stdout).toContain('送りました');
    await expect
      .poll(() => JSON.stringify(prompts(a).map((e) => e.params.prompt)), { timeout: 20_000 })
      .toMatch(/mac2\/api から届きました.*pong/);
  });

  it('carries binary files with a request and its reply, byte for byte', async () => {
    const asked = randomBytes(3 * 1024 * 1024);
    const answered = randomBytes(64 * 1024);
    writeFileSync(join(webDir, '映像.mp4'), asked);
    writeFileSync(join(apiDir, 'out.bin'), answered);
    /** そのプロジェクトの inbox に届いた、その名前のファイル */
    const received = (machine: Machine, project: string, name: string): Buffer | null => {
      const inbox = join(machine.state, 'inbox', project);
      if (!existsSync(inbox)) return null;
      const found = readdirSync(inbox)
        .map((id) => join(inbox, id, name))
        .find((path) => existsSync(path));
      return found === undefined ? null : readFileSync(found);
    };
    // web のエージェントに、ファイルを添えて api へ頼ませる。api は読んで、out.bin を添えて返す
    await a.cli(['send', 'mac1/web', '@sendfile mac2/api 映像.mp4 @files\\n@attach out.bin']);

    await expect.poll(() => received(a, 'web', 'out.bin')?.equals(answered), { timeout: 30_000 }).toBe(true);
    expect(received(b, 'api', '映像.mp4')?.equals(asked)).toBe(true);
    // api のエージェントは、OS の制限の中で同じ中身を読めて、書けなかった
    const digest = createHash('sha256').update(asked).digest('hex');
    await expect
      .poll(() => JSON.stringify(prompts(a).map((e) => e.params.prompt)), { timeout: 20_000 })
      .toContain(`${digest} read-only`);
  });

  it('creates a workspace and posts into its session from the command line, once the owner allows it', async () => {
    expect((await a.cli(['workspace', 'create', '端末から'])).stderr).toContain('許可する必要があります');
    await hub.admin('/admin/machines/mac1/manage', { manage: 'on' });
    const workspace = (await output(a, ['workspace', 'create', '端末から'])).trim();
    expect((await a.cli(['workspace', 'add', workspace, 'mac2/api'])).code).toBe(0);
    expect((await a.cli(['workspace', 'update', workspace, '--instructions', '-'], '丁寧に\n')).code).toBe(0);
    expect((await a.cli(['workspace', 'member', workspace, 'mac2/api', '--read-only', 'on'])).code).toBe(0);
    const session = (await output(a, ['session', 'create', workspace, '--title', '作業'])).trim();
    expect((await a.cli(['session', 'update', workspace, session, '--talk', 'on'])).code).toBe(0);
    expect(JSON.parse(await output(a, ['workspaces']))).toMatchObject([
      {
        id: workspace,
        name: '端末から',
        instructions: '丁寧に\n',
        members: [{ address: 'mac2/api', readOnly: true }],
        sessions: [{ id: session, title: '作業', talk: true }],
      },
    ]);
    const sent = await a.cli(['send', 'mac2/api', '@say 受けた', '--session', session, '--wait']);
    expect(sent).toMatchObject({ code: 0, stdout: '受けた\n' });
    const page = await (await hub.admin(`/admin/chat/${workspace}/${session}`)).text();
    expect(page).toContain('受けた');
  });

  it('shares a versioned file: put from the command line, referenced by #name, and saved back by the agent', async () => {
    await hub.admin('/admin/machines/mac1/manage', { manage: 'on' });
    const workspace = (await output(a, ['workspace', 'create', '共有'])).trim();
    expect((await a.cli(['workspace', 'add', workspace, 'mac2/api'])).code).toBe(0);
    const session = (await output(a, ['session', 'create', workspace])).trim();
    writeFileSync(join(webDir, '台本.md'), '版1\n');
    expect(await a.cli(['shared', 'put', workspace, join(webDir, '台本.md')])).toMatchObject({
      code: 0,
      stdout: '版 1\n',
    });

    const save = JSON.stringify({ name: '台本.md', base: 1, content: '版2\n' });
    const sent = await a.cli([
      'send',
      'mac2/api',
      `@mcp save_shared_file ${save}\n#台本.md を直して`,
      '--session',
      session,
      '--wait',
    ]);
    expect(sent.code).toBe(0);
    expect(sent.stdout).not.toContain('isError');
    // 依頼には、その時点の版が添えられ、受け側に名前と版が知らされる
    expect(JSON.stringify(prompts(b).at(-1))).toContain('台本.md');

    const out = join(webDir, '取得.md');
    expect(await a.cli(['shared', 'get', workspace, '台本.md', '--out', out])).toMatchObject({ code: 0 });
    expect(String(readFileSync(out))).toBe('版2\n');
    // 古い版をもとにした保存は断る
    const stale = await a.cli(['shared', 'put', workspace, join(webDir, '台本.md'), '--base', '1']);
    expect(stale.code).not.toBe(0);
    expect(stale.stderr).toContain('版 2');
  });

  it('operates the hub like the screen with an admin key, until the key is revoked or the hub changes', async () => {
    const page = await (await hub.admin('/admin/admin-keys', { name: 'mac1' })).text();
    const key = /<pre class="secret"[^>]*>(syad_[^<]+)<\/pre>/.exec(page)?.[1] ?? '';
    expect((await a.cli(['admin', 'status'])).stderr).toContain('管理者の鍵がありません');
    expect((await a.cli(['admin', 'key'], `${key}\n`)).code).toBe(0);

    // 端末の許可（ワークスペースの操作）がなくても、管理者として操作できる
    const workspace = (await output(a, ['admin', 'workspace', 'create', '管理'])).trim();
    await a.cli(['admin', 'workspace', 'add', workspace, 'mac2/api']);
    const session = (await output(a, ['admin', 'session', 'create', workspace, '--title', '指示'])).trim();
    expect((await a.cli(['admin', 'session', 'send', workspace, session, '@say はい', '--to', 'mac2/api'])).code).toBe(
      0,
    );
    await appears(a, ['admin', 'messages', '--workspace', workspace], 'mac2/api');
    expect(await output(a, ['admin', 'workspaces'])).toContain('"title": "指示"');

    const added = (await output(a, ['admin', 'machine', 'add', 'extra'])).trim();
    expect(added).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect((await a.cli(['admin', 'machine', 'set', 'extra', '--manage', 'on', '--rotate-days', '7'])).code).toBe(0);
    expect((await a.cli(['admin', 'machine', 'revoke', 'extra'])).code).toBe(0);

    writeFileSync(join(webDir, 'net.html'), '<p>net</p>');
    await a.cli(['admin', 'machine', 'set', 'mac1', '--manage', 'on']);
    const app = (await output(a, ['artifact', 'publish', workspace, join(webDir, 'net.html')])).trim();
    const network = async (): Promise<unknown> =>
      JSON.parse(await output(a, ['admin', 'artifacts', workspace])).artifacts[0].network;
    expect((await a.cli(['admin', 'artifact', 'allow', app, '1'])).code).toBe(0);
    expect(await network()).toBe(1);
    expect((await a.cli(['admin', 'artifact', 'deny', app])).code).toBe(0);
    expect(await network()).toBeNull();
    expect((await a.cli(['admin', 'workspace', 'delete', workspace])).code).toBe(0);
    expect(await output(a, ['admin', 'workspaces'])).not.toContain(workspace);

    // 鍵は /v1/admin だけで使える。機械のキーでは使えない
    const call = (token: string) =>
      fetch(`${hub.origin}/v1/admin/overview`, { headers: { Authorization: `Bearer ${token}` } });
    expect((await call(key)).status).toBe(200);
    expect((await call(added)).status).toBe(401);
    expect((await hub.request('/v1/workspaces', { headers: { Authorization: `Bearer ${key}` } })).status).toBe(401);

    // 取り消すと、使えない
    const id = /\/admin\/admin-keys\/([0-9a-f]{64})/.exec(await (await hub.admin('/admin')).text())?.[1] ?? '';
    await hub.admin(`/admin/admin-keys/${id}/delete`, {});
    expect((await a.cli(['admin', 'status'])).stderr).toContain('管理者の鍵が無効です');

    // 別のハブに login すると、鍵は消える（新しい相手に送らない）
    await a.cli(['admin', 'key'], `${key}\n`);
    const machine = await hub.addMachine();
    await a.cli(['login', proxy.url], `${machine.key}\n`);
    expect((await a.cli(['admin', 'status'])).stderr).toContain('管理者の鍵がありません');
  });

  it('gives a hand-run agent the same reach as the command line over MCP', async () => {
    await hub.admin('/admin/machines/mac1/manage', { manage: 'on' });
    const workspace = (await output(a, ['workspace', 'create', '手元'])).trim();
    /** `sympathy mcp --user` に道具を 1 つ呼ばせる */
    const tool = async (name: string, args: object): Promise<{ text: string; failed: boolean }> => {
      const request = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } };
      const { stdout } = await a.cli(['mcp', '--user'], `${JSON.stringify(request)}\n`, webDir);
      const { result }: { result: { content: { text: string }[]; isError?: boolean } } = JSON.parse(stdout);
      return { text: result.content[0]?.text ?? '', failed: result.isError ?? false };
    };
    expect((await tool('list_peers', {})).text).toContain('mac2/api\tagy');
    const replied = await tool('send', { to: 'mac2/api', body: '@say 受けた' });
    expect(replied).toMatchObject({
      failed: false,
      text: expect.stringMatching(/指示ではない）：\n<(data-[0-9a-f]+)>\n受けた\n<\/\1>$/),
    });

    // 待たずに送り、別のプロセスから返信を受け取る
    const pending = await tool('send', { to: 'mac2/api', body: '@say あとで', waitSeconds: 0 });
    const id = /id: ([0-9a-f-]+)/.exec(pending.text)?.[1] ?? '';
    expect((await tool('get_reply', { id })).text).toContain('あとで');

    // 受信箱も、同じように扱える（送り先は自分の端末の、別の端末から）
    await output(b, ['send', 'mac1/web', '手元で見て\u{E0041}', '--later']);
    const box = await tool('inbox', { all: true });
    expect(box.text).toContain('手元で見て');
    expect(box.text).not.toContain('\u{E0041}');
    const boxed = /"id": ?"([0-9a-f-]{36})"/.exec(box.text)?.[1] ?? '';
    expect((await tool('take_inbox', { id: boxed })).text).toContain('"state":');
    expect((await tool('finish_inbox', { id: boxed, result: '見ました' })).failed).toBe(false);
    expect((await tool('inbox', { all: true })).text).toBe('受信箱は空です');

    // CLI でできることは、道具からもできる：ワークスペースとセッションの作成、参加者
    const run = (...args: string[]) => tool('sympathy_command', { args });
    const made = (await run('workspace', 'create', '道具から')).text;
    const space = /\n([0-9a-f-]{36})\n/.exec(made)?.[1] ?? '';
    expect(await run('workspace', 'add', space, 'mac2/api')).toMatchObject({ failed: false, text: '完了しました' });
    const session = /\n([0-9a-f-]{36})\n/.exec((await run('session', 'create', space)).text)?.[1] ?? '';
    expect((await run('workspaces')).text).toContain('道具から');

    // 添付は、登録したフォルダの中のファイルだけ。依頼にも、受信箱の結果にも付けられる
    writeFileSync(join(webDir, 'note.txt'), 'メモ');
    const sent = await tool('send', { to: 'mac2/api', body: '@say 受け取った', session, files: ['note.txt'] });
    expect(sent).toMatchObject({ failed: false, text: expect.stringContaining('受け取った') });
    writeFileSync(join(webDir, '.env'), 'KEY=1');
    expect(await tool('send', { to: 'mac2/api', body: 'x', files: ['.env'] })).toMatchObject({
      failed: true,
      text: expect.stringContaining('秘密らしいファイル'),
    });
    expect(await tool('send', { to: 'mac2/api', body: 'x', files: ['/etc/hosts'] })).toMatchObject({ failed: true });
    await output(b, ['send', 'mac1/web', '結果を返して', '--later']);
    const waiting = /"id": ?"([0-9a-f-]{36})"/.exec((await tool('inbox', {})).text)?.[1] ?? '';
    expect((await tool('finish_inbox', { id: waiting, result: '添えます', files: ['note.txt'] })).failed).toBe(false);
    await appears(b, ['log'], /返信/);

    // 鍵の入力・常駐・任意のファイルの公開・標準入力は、道具から呼べない
    for (const args of [
      ['login', 'https://example.com'],
      ['claude-token'],
      ['daemon'],
      ['deploy', '--yes'],
      ['artifact', 'publish', space, join(webDir, 'secret.txt')],
      ['admin', 'status'],
      ['workspace', 'update', space, '--instructions', '-'],
    ]) {
      expect(await run(...args)).toMatchObject({ failed: true });
    }
    expect(await tool('sympathy_admin', { args: ['key'] })).toMatchObject({ failed: true });

    const page = join(webDir, 'board.html');
    writeFileSync(page, '<h1>手元</h1>');
    const published = await tool('publish_artifact', { workspace, path: page });
    const artifact = /id: ([0-9a-f-]+)/.exec(published.text)?.[1] ?? '';
    expect((await tool('read_artifact', { id: artifact })).text).toContain('>\n<h1>手元</h1>\n</data-');
    expect((await tool('edit_artifact', { id: artifact, edits: [{ old: '手元', new: '直した' }] })).text).toContain(
      '版 2',
    );
    expect((await tool('edit_artifact', { id: artifact, edits: [{ old: 'ない', new: 'x' }] })).failed).toBe(true);
    expect((await tool('artifact_errors', { id: artifact })).failed).toBe(false);
    expect((await tool('list_artifacts', { workspace })).text).toContain('"name":"board"');

    // 鍵などのファイルは、名前を .html にしたリンクでも出さない
    writeFileSync(join(webDir, 'secret.txt'), 'secret');
    symlinkSync(join(webDir, 'secret.txt'), join(webDir, 'link.html'));
    for (const path of [join(webDir, 'secret.txt'), join(webDir, 'link.html')]) {
      expect(await tool('publish_artifact', { workspace, path })).toMatchObject({ failed: true });
    }
  });

  it('publishes a shared artifact from an agent and shares its state with the command line', async () => {
    await hub.admin('/admin/machines/mac1/manage', { manage: 'on' });
    const workspace = (await output(a, ['workspace', 'create', '共有'])).trim();
    await a.cli(['workspace', 'add', workspace, 'mac2/api']);
    const session = (await output(a, ['session', 'create', workspace])).trim();
    writeFileSync(join(apiDir, 'board.html'), '<h1>板</h1>');
    /** api のエージェントに道具を使わせて、結果の文を返す */
    const ask = async (tool: string, args: object): Promise<string> => {
      const line = `@mcp ${tool} ${JSON.stringify(args)}`;
      const { stdout } = await a.cli(['send', 'mac2/api', line, '--session', session, '--wait']);
      const result: { content: { text: string }[]; isError?: boolean } = JSON.parse(stdout);
      expect(result.isError ?? false).toBe(false);
      return result.content[0]?.text ?? '';
    };
    // 読み取り専用のプロジェクトでも、作った HTML は公開できる
    const published = await ask('publish_artifact', { path: 'board.html', name: '進捗' });
    const id = /id: ([0-9a-f-]+)/.exec(published)?.[1] ?? '';
    expect(published).toContain('版 1');
    expect(await ask('list_artifacts', {})).toContain(`${id}\t進捗\t版 1`);
    expect(await ask('read_artifact', { id })).toContain('<h1>板</h1>');
    // 一部だけ書き換えると、新しい版になる
    expect(await ask('edit_artifact', { id, edits: [{ old: '板', new: '盤' }] })).toContain('版 2');
    expect(await ask('read_artifact', { id })).toContain('<h1>盤</h1>');
    expect(await ask('artifact_errors', { id })).toContain('版 2 のエラーは届いていません');
    await ask('set_artifact_state', { id, key: 'agent', value: '{"ok":true}' });

    expect((await a.cli(['artifact', 'set', id, 'cli', '2'])).code).toBe(0);
    expect(JSON.parse(await output(a, ['artifact', 'state', id]))).toEqual({ agent: { ok: true }, cli: 2 });
    expect(await ask('artifact_state', { id })).toContain('"cli":2');
    writeFileSync(join(webDir, 'next.html'), '<h1>次</h1>');
    await a.cli(['artifact', 'publish', workspace, join(webDir, 'next.html'), '--id', id]);
    expect(await output(a, ['artifact', 'get', id])).toBe('<h1>次</h1>');
    expect(await output(a, ['artifact', 'list', workspace])).toContain('"version": 3');

    // 表は、エージェントと CLI で同じもの
    const added = await ask('artifact_db', { id, request: '{"op":"add","collection":"tasks","data":{"title":"PV"}}' });
    expect(JSON.parse(added)).toMatchObject({ title: 'PV' });
    const listed = await output(a, ['artifact', 'db', id, '{"op":"list","collection":"tasks"}']);
    expect(JSON.parse(listed)).toMatchObject([{ title: 'PV' }]);
  });

  it('holds a --later request until the project takes it from the inbox', async () => {
    // 見えない文字（タグ文字）は、受け側の出力に残さない
    const sent = await output(a, ['send', 'mac2/api', 'あとで見て\u{E0041}', '--later']);
    const id = sent.trim();
    // 受け側のフォルダの中なら、そのプロジェクトの分が出る
    const listed = await b.cli(['inbox'], '', apiDir);
    expect(listed.stdout).toContain('あとで見て');
    expect(listed.stdout).toContain(id);
    expect(listed.stdout).not.toContain('\u{E0041}');
    // `read` の登録は、読み取りのみ
    expect(listed.stdout).toContain('"readOnly": true');
    expect(prompts(b)).toHaveLength(0);

    expect((await b.cli(['inbox', 'take', id])).stdout).toContain('"state": "running"');
    // 接続し直しても、対応中のものは失敗にならず、エージェントにも渡らない
    proxy.cut();
    proxy.restore();
    await appears(b, ['status'], '接続中（mac2）');
    expect((await b.cli(['inbox', '--all'])).stdout).toContain(id);

    expect((await b.cli(['inbox', 'done', id, '確認しました'])).code).toBe(0);
    await appears(a, ['log'], /返信/);
    await expect.poll(() => output(b, ['inbox', '--all']), { timeout: 10_000 }).not.toContain(id);
    expect((await b.cli(['inbox', 'done', id, 'もう一度'])).code).toBe(1);
    expect(prompts(b)).toHaveLength(0);
  });

  it('cancels a running request when the owner deletes it', async () => {
    const id = (await output(a, ['send', 'mac2/api', '@sleep 60000'])).trim();
    await appears(b, ['status'], `処理中 ${id}`);
    await expect.poll(() => prompts(b).length, { timeout: 20_000 }).toBe(1);
    expect((await hub.admin(`/admin/messages/${id}/delete`, {})).status).toBe(303);
    await appears(b, ['status'], '待機');
    expect(b.agentLog().filter((e) => e.method === 'session/cancel')).toHaveLength(1);
    expect((await a.cli(['send', 'mac2/api', 'after', '--wait'])).stdout).toBe('ok: after\n');
  });

  it('cancels the work of a revoked sender and stops its daemon', async () => {
    const id = (await output(a, ['send', 'mac2/api', '@sleep 60000'])).trim();
    await appears(b, ['status'], `処理中 ${id}`);
    await expect.poll(() => prompts(b).length, { timeout: 20_000 }).toBe(1);
    expect((await hub.admin('/admin/machines/mac1/revoke', {})).status).toBe(303);
    await appears(b, ['status'], '待機');
    expect(b.agentLog().filter((e) => e.method === 'session/cancel')).toHaveLength(1);
    // 自分から終えるときは 0：launchd に起こし直させない
    expect(await aExit).toBe(0);
    expect(a.daemonOutput()).toContain('失効');
  });

  it('rotates the machine key by itself, and recovers after the owner reissues it', async () => {
    const added = await hub.addMachine();
    const url = hub.origin.replace('localhost', '127.0.0.1');
    const c = await makeMachine(url, added.key, [binary]);
    const key = (): string => JSON.parse(readFileSync(join(c.state, 'config.json'), 'utf8')).key;
    /** そのキーで、ハブに接続できるか */
    const accepted = async (candidate: string): Promise<boolean> => {
      const res = await fetch(`${hub.origin}/v1/files/none`, { headers: { Authorization: `Bearer ${candidate}` } });
      return res.status !== 401;
    };
    try {
      await c.project('lab');
      // 1 日を 0.5 秒にして、画面で 7 日ごと（3.5 秒）を選ぶ
      await hub.admin(`/admin/machines/${added.name}/rotation`, { days: '7' });
      void c.startDaemon({ SYMPATHY_DAY_MS: '500' });
      await expect.poll(key, { timeout: 30_000, interval: 200 }).not.toBe(added.key);
      const rotated = key();
      expect(await accepted(added.key)).toBe(false);
      await appears(c, ['status'], '接続中');
      expect((await c.cli(['send', 'mac2/api', 'after rotation', '--wait'])).stdout).toBe('ok: after rotation\n');

      const page = await (await hub.admin(`/admin/machines/${added.name}/rekey`, {})).text();
      const reissued = /<pre class="secret"[^>]*>([^<]+)<\/pre>/.exec(page)?.[1] ?? '';
      expect(reissued).not.toBe('');
      expect(await accepted(rotated)).toBe(false);
      await appears(c, ['status'], '接続していません');
      expect((await c.cli(['login', url], `${reissued}\n`)).code).toBe(0);
      await appears(c, ['status'], '接続中');
      // 登録は残っている
      await appears(a, ['peers'], `${added.name}/lab`);
    } finally {
      await c.close();
    }
  }, 120_000);

  it('reconnects after the connection is cut and runs each request once', async () => {
    const running = a.cli(['send', 'mac2/api', '@sleep 2000\n@say slow', '--wait']);
    await expect.poll(() => prompts(b).length, { timeout: 20_000 }).toBe(1);
    proxy.cut();
    await appears(b, ['status'], '接続していません');
    const queued = a.cli(['send', 'mac2/api', 'queued', '--wait']);
    // 切れている間に、処理中のものは終わる（done は、繋がってから届ける）
    await appears(b, ['status'], '待機');
    proxy.restore();
    expect((await running).stdout).toBe('slow\n');
    expect((await queued).stdout).toBe('ok: queued\n');
    expect(prompts(b)).toHaveLength(2);
  });
});
