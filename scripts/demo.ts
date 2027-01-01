// 手元で一式を起こす：ハブ（wrangler dev）と、端末 2 台の常駐。使い方は docs/development.md「手元のデモ」。
// 既定は偽のエージェント（利用枠を使わない）。状態は一時フォルダに残り、`--reset` で消える。

import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { createHmac, createSign, generateKeyPairSync, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type IncomingHttpHeaders, request as httpRequest } from 'node:http';
import { connect, createServer as createTcpServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const HELP = `使い方: pnpm run demo -- [指定]
  --real             偽のエージェントの代わりに、この Mac の agy と codex を使う（利用枠を使う）
  --access           Cloudflare Access のサービストークン方式を、手元の代役で再現する
  --team             招待した人も使うハブ。代役のログインで、人を切り替えて招待を試せる
  --fast-rotation    キーの入れ替えの 1 日を 2 秒にする（30 日ごと → 約 1 分）
  --listen <IP>      その IP（Tailscale など）でも画面を開けるようにする
  --port <番号>      ハブのポート（既定 8787。--access は次の番号も使う）
  --dir <フォルダ>   状態の置き場（既定 /tmp/sympathy-demo）
  --reset            状態を消してから始める`;

const { values: options } = parseArgs({
  // pnpm が渡す区切りは捨てる
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    real: { type: 'boolean', default: false },
    access: { type: 'boolean', default: false },
    team: { type: 'boolean', default: false },
    'fast-rotation': { type: 'boolean', default: false },
    listen: { type: 'string' },
    port: { type: 'string', default: '8787' },
    dir: { type: 'string', default: '/tmp/sympathy-demo' },
    reset: { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});
if (options.help) {
  console.log(HELP);
  process.exit(0);
}

const root = join(import.meta.dirname, '..');
const port = Number(options.port);
const hubUrl = `http://127.0.0.1:${port}`;
const accessUrl = `http://127.0.0.1:${port + 1}`;
const AUDIENCE = 'demo-audience';
const USER_AUDIENCE = 'demo-screen';
const ADMIN_EMAIL = 'admin@demo.local';
const SERVICE = { id: 'demo.access', secret: 'demo-secret' };

if (options.reset) rmSync(options.dir, { recursive: true, force: true });
mkdirSync(options.dir, { recursive: true, mode: 0o700 });
// ソケットのパスに長さの上限があるので、短い場所の実パスを使う
const dir = realpathSync(options.dir);

const MACHINES = [
  { name: 'studio-mac', project: 'game', agent: 'agy', flags: [] as string[], role: 'ゲームの実装担当' },
  { name: 'mac-mini', project: 'video', agent: 'codex', flags: ['--write'], role: '映像制作。PV の絵コンテを書く' },
];

const children: ChildProcess[] = [];
const stop = (): void => {
  // エージェントまで止めるため、プロセスのまとまりごと
  for (const child of children) {
    try {
      if (child.pid !== undefined) process.kill(-child.pid, 'SIGTERM');
    } catch {
      // もう終わっている
    }
  }
};
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
process.on('exit', stop);

function start(name: string, command: string, args: string[], env: NodeJS.ProcessEnv): ChildProcess {
  const log = openSync(join(dir, `${name}.log`), 'a');
  const child = spawn(command, args, { cwd: root, env, detached: true, stdio: ['ignore', log, log] });
  child.on('exit', (code) => {
    if (code !== null && code !== 0) console.error(`${name} が終了しました（${code}）。${join(dir, `${name}.log`)}`);
  });
  children.push(child);
  return child;
}

async function waitFor(what: string, check: () => Promise<boolean>): Promise<void> {
  const until = Date.now() + 60_000;
  while (Date.now() < until) {
    if (await check().catch(() => false)) return;
    await sleep(300);
  }
  throw new Error(`${what}を待ちきれませんでした。${dir} の *.log を確かめてください`);
}

/**
 * Cloudflare Access の代役。端末の接続（`/v1`）は、`--access` ならサービストークンを確かめる。
 * 画面は、`--team` なら、ログインする人を選ばせる。通した要求には、署名を付けてハブへ中継する
 */
async function fakeAccess(): Promise<(email: string) => string> {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'demo', alg: 'RS256', use: 'sig' };
  const part = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
  const assertion = (claims: Record<string, unknown>): string => {
    const body = { iss: accessUrl, exp: Math.floor(Date.now() / 1000) + 300, ...claims };
    const head = `${part({ alg: 'RS256', kid: 'demo' })}.${part(body)}`;
    return `${head}.${createSign('RSA-SHA256').update(head).sign(privateKey).toString('base64url')}`;
  };
  /** 中継するときに足すヘッダー。通さないなら null */
  const admit = (url: string, headers: IncomingHttpHeaders): Record<string, string> | null => {
    if (url.startsWith('/v1/')) {
      if (!options.access) return {};
      const ok = headers['cf-access-client-id'] === SERVICE.id && headers['cf-access-client-secret'] === SERVICE.secret;
      return ok ? { 'cf-access-jwt-assertion': assertion({ aud: [AUDIENCE] }) } : null;
    }
    if (!options.team) return {};
    const email = signedIn(headers.cookie ?? '');
    if (email === null) return null;
    return { 'cf-access-jwt-assertion': assertion({ aud: [USER_AUDIENCE], email }) };
  };
  // 代役のログインは、そのままだと誰でも管理者になれる。ほかの PC へ開くときは、管理トークンを合言葉にする。
  // Cookie は署名を付ける（書き換えて別の人にならないように）
  const key = randomBytes(32);
  const signature = (email: string): Buffer => createHmac('sha256', key).update(email).digest();
  const session = (email: string): string => `${encodeURIComponent(email)}~${signature(email).toString('base64url')}`;
  const signedIn = (cookie: string): string | null => {
    const found = /(?:^|; )demo_user=([^;~]+)~([A-Za-z0-9_-]+)/.exec(cookie);
    if (found === null) return null;
    const email = decodeURIComponent(found[1] ?? '');
    const given = Buffer.from(found[2] ?? '', 'base64url');
    const expected = signature(email);
    return given.length === expected.length && timingSafeEqual(given, expected) ? email : null;
  };
  const password =
    options.listen === undefined ? '' : '<p><input name="password" type="password" placeholder="管理トークン" required></p>';
  const picker = (back: string): string => `<!doctype html><meta charset="utf-8"><title>代役のログイン</title>
<body style="font:16px system-ui;max-width:28rem;margin:4rem auto;padding:0 1rem">
<h1>代役のログイン</h1>
<p>Cloudflare Access の代わりです。どの人として開くかを決めます（手元のデモだけ）。</p>
<form action="/cdn-cgi/access/login"><input type="hidden" name="back" value="${back.replace(/["<>&]/g, '')}">
${password}<p><button name="email" value="${ADMIN_EMAIL}">管理者（${ADMIN_EMAIL}）</button></p></form>
<form action="/cdn-cgi/access/login"><input type="hidden" name="back" value="${back.replace(/["<>&]/g, '')}">
${password}<p><input name="email" type="email" value="guest@demo.local" required> <button>この人として開く</button></p></form>`;

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', accessUrl);
    if (url.pathname === '/cdn-cgi/access/certs') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
      return;
    }
    if (url.pathname === '/cdn-cgi/access/login' || url.pathname === '/cdn-cgi/access/logout') {
      const email = url.searchParams.get('email') ?? '';
      const back = url.searchParams.get('back') ?? '/admin';
      if (email !== '' && options.listen !== undefined && url.searchParams.get('password') !== adminToken) {
        res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }).end('合言葉（管理トークン）が違います');
        return;
      }
      const cookie = 'Path=/; HttpOnly; SameSite=Lax';
      res.writeHead(303, {
        'set-cookie': email === '' ? `demo_user=; ${cookie}; Max-Age=0` : `demo_user=${session(email)}; ${cookie}`,
        location: back.startsWith('/') && !back.startsWith('//') ? back : '/admin',
      });
      res.end();
      return;
    }
    const added = admit(url.pathname, req.headers);
    if (added === null) {
      if (url.pathname.startsWith('/v1/')) res.writeHead(403).end('demo access: service token required');
      else res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(picker(url.pathname));
      return;
    }
    const headers = { ...req.headers, 'cf-access-jwt-assertion': undefined, ...added };
    const upstream = httpRequest(`${hubUrl}${req.url}`, { method: req.method, headers }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    });
    upstream.on('error', () => res.destroy());
    req.pipe(upstream);
  });
  server.on('upgrade', (req, socket, head) => {
    const added = admit(req.url ?? '/', req.headers);
    if (added === null) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const upstream = connect({ host: '127.0.0.1', port }, () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      for (const [name, value] of Object.entries(added)) lines.push(`${name}: ${value}`);
      lines.push('', '');
      upstream.write(lines.join('\r\n'));
      upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
    socket.on('close', () => upstream.destroy());
  });
  const listening = Promise.withResolvers<void>();
  server.listen(port + 1, '127.0.0.1', listening.resolve);
  await listening.promise;
  return session;
}

const tokenFile = join(dir, 'admin-token');
if (!existsSync(tokenFile))
  writeFileSync(tokenFile, `sympathy-demo-${randomBytes(16).toString('hex')}`, { mode: 0o600 });
const adminToken = readFileSync(tokenFile, 'utf8').trim();

const vars = [`ADMIN_TOKEN=${adminToken}`];
const proxied = options.access || options.team;
if (proxied) vars.push(`ACCESS_TEAM_DOMAIN=${accessUrl}`);
if (options.access) vars.push(`ACCESS_AUD=${AUDIENCE}`);
if (options.team) vars.push(`ACCESS_USER_AUD=${USER_AUDIENCE}`, `ADMIN_EMAIL=${ADMIN_EMAIL}`);
const envFile = join(dir, 'hub.env');
writeFileSync(envFile, `${vars.join('\n')}\n`, { mode: 0o600 });

const healthy = async (): Promise<boolean> => (await fetch(`${hubUrl}/health`)).ok;
if (await healthy().catch(() => false))
  throw new Error(`${hubUrl} はもう使われています。そのハブを止めるか、--port で別の番号を指定してください`);
const sessionOf = proxied ? await fakeAccess() : null;
start(
  'hub',
  join(root, 'node_modules/.bin/wrangler'),
  ['dev', '-c', 'hub/wrangler.jsonc', '--port', String(port), '--persist-to', join(dir, 'state'), '--env-file', envFile],
  { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
);
await waitFor('ハブ', healthy);

// 画面の操作（ログイン・端末の追加・ワークスペース）。招待の形では、代役の管理者として
const screenUrl = options.team ? accessUrl : hubUrl;
async function signIn(): Promise<string> {
  if (options.team && sessionOf !== null) return `demo_user=${sessionOf(ADMIN_EMAIL)}`;
  const login = await fetch(`${hubUrl}/admin/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { Origin: hubUrl },
    body: new URLSearchParams({ token: adminToken }),
  });
  const session = login.headers.getSetCookie()[0]?.split(';')[0];
  if (login.status !== 303 || session === undefined)
    throw new Error('管理画面にログインできません（--reset を試してください）');
  return session;
}
const cookie = await signIn();
const admin = (path: string, form: Record<string, string> | [string, string][]) =>
  fetch(`${screenUrl}${path}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { Cookie: cookie, Origin: screenUrl },
    body: new URLSearchParams(form),
  });

// 偽のエージェントは、テストと同じもの
const bin = join(dir, 'bin');
mkdirSync(bin, { recursive: true });
for (const name of ['agy', 'codex-acp', 'codex']) {
  const shim = `#!/bin/sh\nexec "${process.execPath}" "${join(root, 'daemon/test/fake-agent.ts')}" "$@"\n`;
  writeFileSync(join(bin, name), shim);
  chmodSync(join(bin, name), 0o755);
}
const agentHome = join(dir, 'home');
mkdirSync(agentHome, { recursive: true });

const main = join(root, 'daemon/src/main.ts');
for (const machine of MACHINES) {
  const home = join(dir, machine.name);
  const project = join(dir, 'projects', machine.project);
  mkdirSync(project, { recursive: true });
  const readme = join(project, 'README.md');
  if (!existsSync(readme)) writeFileSync(readme, `# ${machine.project}\n\nデモ用の作り物のプロジェクト。\n`);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SYMPATHY_HOME: home,
    ...(options.real ? {} : { SYMPATHY_AGENT_PATH_DIR: bin, HOME: agentHome, FAKE_LOG: join(dir, 'agent.log') }),
    ...(options['fast-rotation'] ? { SYMPATHY_DAY_MS: '2000' } : {}),
  };
  const cli = (args: string[], input = ''): void => {
    const result = spawnSync(process.execPath, [main, ...args], { env, input, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`${machine.name}: ${args[0]} に失敗しました\n${result.stderr}`);
  };
  const config = join(home, 'config.json');
  const saved = existsSync(config) ? (JSON.parse(readFileSync(config, 'utf8')) as { key?: string; hub?: string }) : {};
  const url = proxied ? accessUrl : hubUrl;
  if (saved.key === undefined || saved.key === null) {
    const page = await (await admin('/admin/machines', { name: machine.name })).text();
    const key = /<pre class="secret"[^>]*>([^<]+)<\/pre>/.exec(page)?.[1];
    if (key === undefined) throw new Error(`端末 ${machine.name} を追加できません（--reset を試してください）`);
    cli(['login', url], `${key}\n`);
    cli(['add', project, '--agent', machine.agent, '--role', machine.role, ...machine.flags]);
  } else if (saved.hub !== url) cli(['login', url], `${saved.key}\n`);
  cli(['access-token'], options.access ? `${SERVICE.id} ${SERVICE.secret}\n` : '\n');
  start(machine.name, process.execPath, [main, 'daemon'], env);
}

const connected = async (): Promise<boolean> => {
  const page = await (await fetch(`${screenUrl}/admin`, { headers: { Cookie: cookie } })).text();
  return (page.match(/<span class="badge ok">接続中<\/span>/g)?.length ?? 0) >= MACHINES.length;
};
await waitFor('端末の接続', connected);

const marker = join(dir, 'workspace');
if (!existsSync(marker)) {
  const path = (await admin('/admin/chat', { name: 'デモ' })).headers.get('Location') ?? '';
  await admin(
    `${path}/members`,
    MACHINES.map((m): [string, string] => ['member', `${m.name}/${m.project}`]),
  );
  const session = (await admin(path, { title: '' })).headers.get('Location') ?? '';
  writeFileSync(marker, session);
}

if (options.listen !== undefined) {
  createTcpServer((client) => {
    const upstream = connect({ host: '127.0.0.1', port: options.team ? port + 1 : port });
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.pipe(upstream).pipe(client);
  }).listen(port, options.listen);
}

const shown = options.listen === undefined ? screenUrl : `http://${options.listen}:${port}`;
console.log(`
画面:         ${shown}${readFileSync(marker, 'utf8')}
${options.team ? `ログイン:     代役の画面で人を選ぶ（管理者は ${ADMIN_EMAIL}）` : `管理トークン: ${adminToken}`}
エージェント: ${options.real ? '実物（agy・codex。利用枠を使います）' : '偽物（送った文を「ok: …」で返します。利用枠は使いません）'}
接続の守り:   機械のキー${options.access ? ' + サービストークン（代役）' : ''}
状態と記録:   ${dir}
止めるには Ctrl-C。`);
