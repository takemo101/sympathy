// CLI（F6・F10）。失敗は Error を投げる（main.ts が標準エラーに出して終了コード 1）。

import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { AGENTS, isAgentKind, isName, LIMITS, utf8Length } from '../../shared/protocol.ts';
import { sandboxable } from './acp/sandbox.ts';
import { admin } from './cli-admin.ts';
import { isKey, isTokenPart, loadConfig, normalizeHubUrl, type Project, saveConfig } from './config.ts';
import { ensureHome, homeDir, selfCommand, socketPath } from './files.ts';
import { downloadFile, FILE_MS, hubJson } from './hub.ts';
import { IpcUnavailable, ipcAlive, ipcRequest } from './ipc.ts';
import { field, listField, messageOf, textField } from './json.ts';
import { peerLine, visible } from './lines.ts';
import { readRecords } from './store.ts';

const CALL_MS = 60_000;
const POLL_MS = 300;

export const USAGE = `使い方:
  sympathy login <ハブのURL>          端末のキーを標準入力から読んで保存する
  sympathy add <フォルダ> --agent ${AGENTS.join('|')} [--name 名前] [--role 説明] [--write]
                                       （omp は --accept-risk が要る）
  sympathy remove <名前>
  sympathy list
  sympathy daemon                      常駐する（前面）
  sympathy status
  sympathy peers
  sympathy send <宛先> <本文>|- [--session セッションID] [--wait] [--timeout 秒] [--later] [--file パス]…
                                       （--later は相手を起こさず、受信箱に置く。添付は登録したプロジェクトの中だけ）
  sympathy inbox [--project 名前 | --all]        このフォルダのプロジェクトの受信箱
  sympathy inbox take <ID>             取り出して対応中にする（添付は保存する）
  sympathy inbox done <ID> <結果>|- [--fail] [--file パス]…  結果を返して終える
  sympathy workspaces                  ワークスペース・参加者・セッションを JSON で出す
  sympathy workspace create <名前>
  sympathy workspace update <ワークスペースID> [--name 名前] [--instructions 指示|-]
  sympathy workspace add <ワークスペースID> <宛先>...
  sympathy workspace remove <ワークスペースID> <宛先>...
  sympathy workspace member <ワークスペースID> <宛先> [--role 役割] [--read-only on|off] [--attach on|off]
                                       [--model 値] [--effort 値]
  sympathy session create <ワークスペースID> [--title 題] [--talk on|off]
  sympathy session update <ワークスペースID> <セッションID> [--title 題] [--talk on|off]
  sympathy artifact list <ワークスペースID>
  sympathy artifact publish <ワークスペースID> <HTMLファイル> [--name 名前] [--id アーティファクトID]
  sympathy artifact get <アーティファクトID>          最新の版の HTML を出す
  sympathy artifact state <アーティファクトID>        共有状態を JSON で出す
  sympathy artifact errors <アーティファクトID>       開いた画面で起きたエラーを出す
  sympathy artifact set <アーティファクトID> <項目> [JSONの値]    値を省くと消す
  sympathy artifact db <アーティファクトID> <JSONの要求>    表の操作（{"op":"list","collection":"tasks"} など）
  sympathy log [-n 件数]
  sympathy admin …                     管理画面と同じ操作（管理者の鍵が要る。sympathy admin で一覧）
  sympathy mcp --user                  手元の対話エージェント向けの MCP サーバー（権限は CLI と同じ）
  sympathy access-token                Cloudflare Access のサービストークンを標準入力から読んで保存する（空で削除）
  sympathy claude-token                claude setup-token のトークンを標準入力から読んで保存する（空で削除）
  sympathy service plist`;

interface Options {
  readonly positional: string[];
  readonly values: Map<string, string>;
}

/** valued は値を取る指定、flags は取らない指定。`--` のあとは、指定とみなさない */
export function parseArgs(args: readonly string[], valued: readonly string[], flags: readonly string[]): Options {
  const positional: string[] = [];
  const values = new Map<string, string>();
  let literal = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (literal || arg === '-' || !arg.startsWith('-')) positional.push(arg);
    else if (arg === '--') literal = true;
    else if (flags.includes(arg)) values.set(arg, '');
    else if (valued.includes(arg)) {
      const value = args[i + 1];
      if (value === undefined) throw new Error(`${arg} には値が要ります`);
      values.set(arg, value);
      i += 1;
    } else throw new Error(`知らない指定です：${arg}\n${USAGE}`);
  }
  return { positional, values };
}

export function only(options: Options, count: number): string[] {
  if (options.positional.length !== count) throw new Error(USAGE);
  return options.positional;
}

export type Call = (method: string, path: string, body: Record<string, unknown>) => Promise<unknown>;

/** 常駐への要求の口。常駐がいなければ理由を言う */
export function daemonCall(): Call {
  const home = ensureHome();
  const socket = socketPath(home);
  const token = loadConfig(home).token;
  return async (method, path, body) => {
    try {
      // ファイルを預ける間は長く待つ。早く諦めると、送れたのに失敗に見えて、送り直される
      const files = Array.isArray(body.files) ? Math.min(body.files.length, LIMITS.files) : 0;
      const response = await ipcRequest(socket, { method, path, token, body }, CALL_MS + files * FILE_MS);
      if (response.status !== 200) throw new Error(textField(response.body, 'error') || '常駐が断りました');
      return response.body;
    } catch (e) {
      if (e instanceof IpcUnavailable)
        throw new Error('常駐プログラムが動いていません。sympathy daemon を起こしてください');
      throw e;
    }
  };
}

/** 常駐中なら、設定を読み直させる */
async function reloadDaemon(home: string): Promise<void> {
  if (await ipcAlive(socketPath(home))) await daemonCall()('POST', '/reload', {});
}

/** 打ち込まれた 1 行か、流し込まれた全部 */
export function readSecretLine(prompt: string): Promise<string> {
  if (process.stdin.isTTY !== true) return Promise.resolve(readFileSync(0, 'utf8').trim());
  process.stderr.write(prompt);
  const { promise, resolve: done } = Promise.withResolvers<string>();
  let text = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    text += chunk;
    if (!text.includes('\n')) return;
    process.stdin.pause();
    done(text.trim());
  });
  process.stdin.on('end', () => done(text.trim()));
  return promise;
}

async function login(args: readonly string[]): Promise<void> {
  const [url = ''] = only(parseArgs(args, [], []), 1);
  const hub = normalizeHubUrl(url);
  const key = await readSecretLine('端末のキーを貼り付けて Enter: ');
  if (!isKey(key)) throw new Error('キーの形が違います（管理画面で発行した端末のキーを、そのまま渡してください）');
  const home = ensureHome();
  const old = loadConfig(home);
  // 管理者の鍵は、ハブごと。別のハブに切り替えたら消す（新しい相手に送らない）
  const adminKey = old.hub === hub ? old.adminKey : null;
  saveConfig(home, { ...old, hub, key, nextKey: null, keyAt: Date.now(), adminKey });
  await reloadDaemon(home);
  console.log(`${hub} のキーを保存しました`);
}

async function accessToken(args: readonly string[]): Promise<void> {
  only(parseArgs(args, [], []), 0);
  const line = await readSecretLine(
    'サービストークンの「Client ID」と「Client Secret」を、空白で区切って Enter（空で削除）: ',
  );
  const [id = '', secret = '', extra] = line.split(/\s+/);
  if (line !== '' && (!isTokenPart(id) || !isTokenPart(secret) || extra !== undefined))
    throw new Error('形が違います（Client ID と Client Secret の 2 つを、空白で区切って渡してください）');
  const home = ensureHome();
  saveConfig(home, { ...loadConfig(home), access: line === '' ? null : { id, secret } });
  await reloadDaemon(home);
  console.log(line === '' ? 'サービストークンを消しました' : 'サービストークンを保存しました');
}

async function claudeToken(args: readonly string[]): Promise<void> {
  only(parseArgs(args, [], []), 0);
  const token = await readSecretLine('claude setup-token のトークンを貼り付けて Enter（空で削除）: ');
  // 打ち間違い（端末の出力ごと貼るなど）を、起こすときの失敗にしない
  if (token !== '' && !/^[A-Za-z0-9_.-]{1,4096}$/.test(token))
    throw new Error('トークンの形が違います（claude setup-token が出したトークンだけを渡してください）');
  const home = ensureHome();
  saveConfig(home, { ...loadConfig(home), claudeToken: token === '' ? null : token });
  await reloadDaemon(home);
  console.log(token === '' ? 'claude のトークンを消しました' : 'claude のトークンを保存しました');
}

const contains = (dir: string, path: string): boolean => path === dir || path.startsWith(`${dir === '/' ? '' : dir}/`);

async function add(args: readonly string[]): Promise<void> {
  const options = parseArgs(args, ['--agent', '--name', '--role'], ['--write', '--accept-risk']);
  const [folder = ''] = only(options, 1);
  const agent = options.values.get('--agent');
  if (!isAgentKind(agent)) throw new Error(`--agent ${AGENTS.join('|')} を指定してください`);
  if (agent === 'omp' && !options.values.has('--accept-risk'))
    throw new Error(
      'omp は、他の PC からの依頼で認証情報の DB（~/.omp/agent/agent.db）にコマンドを仕込まれ、次に持ち主が omp を使うときに OS の制限の外で実行されるおそれがあります。承知のうえで登録するなら --accept-risk を付けてください',
    );
  let path: string;
  try {
    path = realpathSync(resolve(folder));
  } catch {
    throw new Error(`フォルダがありません：${folder}`);
  }
  if (!statSync(path).isDirectory()) throw new Error(`フォルダではありません：${folder}`);
  if (!sandboxable(path)) throw new Error('フォルダの名前に " や制御文字があると、OS の制限をかけられません');
  const home = ensureHome();
  // ホームやその上を登録すると、write で何でも書けてしまう
  if (contains(path, realpathSync(homedir())))
    throw new Error('ホームフォルダ（やその上）は登録できません。プロジェクトのフォルダを指定してください');
  if (contains(path, home) || contains(home, path)) throw new Error('SYMPATHY_HOME と重なるフォルダは登録できません');
  const name = options.values.get('--name') ?? basename(path);
  if (!isName(name))
    throw new Error(`名前は小文字の英数字と - _ で 32 字までにしてください：${name}（--name で指定できます）`);
  const description = options.values.get('--role') ?? '';
  if (description.length > LIMITS.description || /\p{Cc}/u.test(description))
    throw new Error(`--role は改行なしの ${String(LIMITS.description)} 字までにしてください`);
  const config = loadConfig(home);
  if (config.projects.some((p) => p.name === name))
    throw new Error(`${name} は登録済みです（sympathy remove ${name}）`);
  if (config.projects.length >= LIMITS.projects) throw new Error(`登録は ${String(LIMITS.projects)} 件までです`);
  const access = options.values.has('--write') ? 'write' : 'read';
  const project: Project = { name, agent, access, description, path };
  saveConfig(home, { ...config, projects: [...config.projects, project] });
  await reloadDaemon(home);
  console.log(`${name} を登録しました（${agent}・${project.access}）`);
}

async function remove(args: readonly string[]): Promise<void> {
  const [name = ''] = only(parseArgs(args, [], []), 1);
  const home = ensureHome();
  const config = loadConfig(home);
  const projects = config.projects.filter((p) => p.name !== name);
  if (projects.length === config.projects.length) throw new Error(`${name} は登録されていません`);
  saveConfig(home, { ...config, projects });
  await reloadDaemon(home);
  console.log(`${name} の登録を消しました`);
}

function list(args: readonly string[]): void {
  only(parseArgs(args, [], []), 0);
  for (const p of loadConfig(ensureHome()).projects)
    console.log(`${p.name}\t${p.agent}\t${p.access}\t${p.path}${p.description === '' ? '' : `\t${p.description}`}`);
}

async function status(args: readonly string[]): Promise<void> {
  only(parseArgs(args, [], []), 0);
  const state = await daemonCall()('GET', '/status', {});
  const connection =
    field(state, 'connected') === true ? `接続中（${textField(state, 'machine')}）` : '接続していません';
  console.log(`ハブ: ${textField(state, 'hub')} ${connection}`);
  for (const p of listField(state, 'projects')) {
    const running = textField(p, 'running');
    const error = textField(p, 'error');
    console.log(
      `${textField(p, 'name')}\t${textField(p, 'agent')}\t${textField(p, 'access')}\t` +
        `${running === '' ? '待機' : `処理中 ${running}`}\t待ち ${String(field(p, 'queued'))}` +
        `${error === '' ? '' : `\t直近の失敗: ${error}`}`,
    );
  }
}

async function peers(args: readonly string[]): Promise<void> {
  only(parseArgs(args, [], []), 0);
  const result = await daemonCall()('GET', '/peers', {});
  for (const p of listField(result, 'peers')) console.log(peerLine(p));
}

async function send(args: readonly string[]): Promise<void> {
  const attached = takeAll(args, '--file');
  const options = parseArgs(attached.rest, ['--timeout', '--session'], ['--wait', '--later']);
  const [to = '', text = ''] = only(options, 2);
  const body = text === '-' ? readFileSync(0, 'utf8') : text;
  if (utf8Length(body) > LIMITS.body) throw new Error('本文は 16KB までです');
  const seconds = Number(options.values.get('--timeout') ?? '600');
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 86_400)
    throw new Error('--timeout は 1〜86400 の秒数にしてください');
  const wait = options.values.has('--wait');
  const later = options.values.has('--later');
  if (wait && later) throw new Error('--later の返事は、取り出されてから届きます。--wait は付けられません');
  const deadline = Date.now() + seconds * 1000;
  const call = daemonCall();
  // 受け口は少し長く残す：期限ちょうどの返信を取りこぼさない
  const session = options.values.get('--session') ?? '';
  const sent = await call('POST', '/send', {
    to,
    body,
    session,
    later,
    ...attachmentsOf(attached.values),
    waitMs: wait ? seconds * 1000 + 10_000 : 0,
  });
  const id = textField(sent, 'id');
  if (!wait) {
    console.log(id);
    return;
  }
  const reply = await waitReply(call, id, deadline);
  if (reply === null)
    throw new Error(`返信を待ちきれませんでした（依頼は送ってあります。id: ${id}。あとで sympathy log）`);
  // 端末に出すときは、他の PC から来た制御文字で端末を操作させない
  const raw = textField(reply, 'body');
  const answer = process.stdout.isTTY === true ? visible(raw) : raw;
  if (field(reply, 'ok') !== true) throw new Error(`${textField(reply, 'from')} は失敗しました：\n${answer}`);
  console.log(answer);
}

/** 受信箱は対話中のエージェントが読む。利用者に見えない文字は、出力先が端末でなくても落とす */
function printForAgent(value: unknown): void {
  console.log(visible(JSON.stringify(value, null, 2)));
}

/** いまのフォルダが含まれる登録プロジェクト（入れ子なら深い方） */
export function projectHere(): string {
  const here = realpathSync(process.cwd());
  let found = '';
  let depth = -1;
  for (const p of loadConfig(ensureHome()).projects) {
    if ((here === p.path || here.startsWith(`${p.path}/`)) && p.path.length > depth) {
      found = p.name;
      depth = p.path.length;
    }
  }
  if (found === '') throw new Error('このフォルダは登録されていません。--project 名前 か --all を指定してください');
  return found;
}

/** 添付を ~/.sympathy/inbox/<ID>/ に保存して、場所を返す。名前は送り主が決めた文字なので、フォルダから出さない */
export async function saveAttachments(id: string, files: readonly unknown[]): Promise<string[]> {
  if (files.length === 0) return [];
  const config = loadConfig(ensureHome());
  if (config.hub === null || config.key === null) throw new Error('先に sympathy login してください');
  const dir = join(ensureHome(), 'inbox', basename(id));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const saved: string[] = [];
  for (const [i, file] of files.entries()) {
    const safe = basename(textField(file, 'name')).replace(/[\p{Cc}\p{Cf}]/gu, '');
    const path = join(dir, `${String(i + 1)}-${safe || 'file'}`);
    try {
      writeFileSync(path, await downloadFile(config.hub, config.key, config.access, textField(file, 'id')));
      saved.push(path);
    } catch (e) {
      saved.push(`${safe}：取得できません（${messageOf(e)}）`);
    }
  }
  return saved;
}

export async function finishInbox(id: string, ok: boolean, body: string, paths: readonly string[]): Promise<void> {
  const request = attachmentsOf(paths);
  const files = request.files.length === 0 ? [] : listField(await daemonCall()('POST', '/upload', request), 'files');
  await hubRequest('POST', `/v1/inbox/${encodeURIComponent(id)}/done`, { ok, body, files });
}

/** 受信箱（F26）。本文は他の人が書いたデータ。どれを片付けるかは、利用者が決める */
async function inbox(args: readonly string[]): Promise<void> {
  const [action] = args;
  if (action === 'take') {
    const [id = ''] = only(parseArgs(args.slice(1), [], []), 1);
    const taken = field(await hubRequest('POST', `/v1/inbox/${encodeURIComponent(id)}/take`, {}), 'item');
    const saved = await saveAttachments(id, listField(taken, 'files'));
    printForAgent({ item: taken, savedFiles: saved });
    return;
  }
  if (action === 'done') {
    const attached = takeAll(args.slice(1), '--file');
    const options = parseArgs(attached.rest, [], ['--fail']);
    const [id = '', text = ''] = only(options, 2);
    const body = text === '-' ? readFileSync(0, 'utf8') : text;
    const ok = !options.values.has('--fail');
    await finishInbox(id, ok, body, attached.values);
    console.log('完了にして、結果を返しました');
    return;
  }
  const options = parseArgs(args, ['--project'], ['--all']);
  only(options, 0);
  const project = options.values.has('--all') ? null : (options.values.get('--project') ?? projectHere());
  const query = project === null ? '' : `?project=${encodeURIComponent(project)}`;
  printForAgent(listField(await hubRequest('GET', `/v1/inbox${query}`, null), 'items'));
}

/** 常駐が受け取った返信。`deadline` まで待って、来なければ null */
export async function waitReply(call: Call, id: string, deadline: number): Promise<unknown> {
  for (;;) {
    const reply = field(await call('POST', '/reply', { id }), 'reply');
    if (reply !== null && reply !== undefined) return reply;
    if (Date.now() >= deadline) return null;
    const pause = Promise.withResolvers<void>();
    setTimeout(pause.resolve, POLL_MS);
    await pause.promise;
  }
}

/** ハブの HTTP の口を呼ぶ。キーは設定にあるので、制限の中のエージェントは使えない */
export async function hubRequest(method: string, path: string, body: Record<string, unknown> | null): Promise<unknown> {
  const config = loadConfig(ensureHome());
  if (config.hub === null || config.key === null) throw new Error('先に sympathy login してください');
  return hubJson(config.hub, config.key, config.access, method, path, body);
}

/** 何度でも指定できる値を抜き出して、残りを返す */
function takeAll(args: readonly string[], option: string): { values: string[]; rest: string[] } {
  const values: string[] = [];
  const rest: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (arg !== option) {
      rest.push(arg);
      continue;
    }
    const value = args[i + 1];
    if (value === undefined) throw new Error(`${option} には値が要ります`);
    values.push(value);
    i += 1;
  }
  return { values, rest };
}

/** 添付の指定。いまのフォルダから書けるように、常駐へは絶対パスで渡す */
export function attachmentsOf(paths: readonly string[]): { files: string[]; project: string } {
  if (paths.length === 0) return { files: [], project: '' };
  return { files: paths.map((path) => resolve(path)), project: projectHere() };
}

export function onOff(value: string, option: string): boolean {
  if (value !== 'on' && value !== 'off') throw new Error(`${option} は on か off にしてください`);
  return value === 'on';
}

export type HubRequest = (method: string, path: string, body: Record<string, unknown> | null) => Promise<unknown>;

/** 他の人が書いた文字を含む。JSON が逃がさない制御文字もあるので、端末に出すときは落とす */
export function printJson(value: unknown): void {
  const text = JSON.stringify(value, null, 2);
  console.log(process.stdout.isTTY === true ? visible(text) : text);
}

async function workspaces(args: readonly string[]): Promise<void> {
  only(parseArgs(args, [], []), 0);
  printJson(listField(await hubRequest('GET', '/v1/workspaces', null), 'workspaces'));
}

/** `base` は、ワークスペースの口（端末のキーなら `/v1/workspaces`） */
export async function workspace(args: readonly string[], request: HubRequest, base: string): Promise<void> {
  const workspacePath = (id: string): string => `${base}/${encodeURIComponent(id)}`;
  const action = args[0] ?? '';
  const rest = args.slice(1);
  if (action === 'create') {
    const [name = ''] = only(parseArgs(rest, [], []), 1);
    console.log(textField(await request('POST', base, { name }), 'id'));
  } else if (action === 'update') {
    const options = parseArgs(rest, ['--name', '--instructions'], []);
    const [id = ''] = only(options, 1);
    const body: Record<string, unknown> = {};
    const name = options.values.get('--name');
    const instructions = options.values.get('--instructions');
    if (name !== undefined) body.name = name;
    if (instructions !== undefined) body.instructions = instructions === '-' ? readFileSync(0, 'utf8') : instructions;
    await request('POST', workspacePath(id), body);
  } else if (action === 'add' || action === 'remove') {
    const [id = '', ...addresses] = parseArgs(rest, [], []).positional;
    if (addresses.length === 0) throw new Error(USAGE);
    const body: Record<string, unknown> = {};
    body[action] = addresses;
    await request('POST', `${workspacePath(id)}/members`, body);
  } else if (action === 'member') {
    const options = parseArgs(rest, ['--role', '--read-only', '--attach', '--model', '--effort'], []);
    const [id = '', address = ''] = only(options, 2);
    const body: Record<string, unknown> = { address };
    const role = options.values.get('--role');
    const readOnly = options.values.get('--read-only');
    const attach = options.values.get('--attach');
    const model = options.values.get('--model');
    const effort = options.values.get('--effort');
    if (role !== undefined) body.role = role;
    if (readOnly !== undefined) body.readOnly = onOff(readOnly, '--read-only');
    if (attach !== undefined) body.attach = onOff(attach, '--attach');
    if (model !== undefined) body.model = model;
    if (effort !== undefined) body.effort = effort;
    await request('POST', `${workspacePath(id)}/member`, body);
  } else throw new Error(USAGE);
}

export async function session(args: readonly string[], request: HubRequest, base: string): Promise<void> {
  const workspacePath = (id: string): string => `${base}/${encodeURIComponent(id)}`;
  const action = args[0] ?? '';
  const options = parseArgs(args.slice(1), ['--title', '--talk'], []);
  const body: Record<string, unknown> = {};
  const title = options.values.get('--title');
  const talk = options.values.get('--talk');
  if (title !== undefined) body.title = title;
  if (talk !== undefined) body.talk = onOff(talk, '--talk');
  if (action === 'create') {
    const [id = ''] = only(options, 1);
    console.log(textField(await request('POST', `${workspacePath(id)}/sessions`, body), 'id'));
  } else if (action === 'update') {
    const [id = '', sessionId = ''] = only(options, 2);
    await request('POST', `${workspacePath(id)}/sessions/${encodeURIComponent(sessionId)}`, body);
  } else throw new Error(USAGE);
}

async function artifact(args: readonly string[]): Promise<void> {
  const action = args[0] ?? '';
  const options = parseArgs(args.slice(1), ['--name', '--id'], []);
  const [first = '', second = '', third] = options.positional;
  if (first === '') throw new Error(USAGE);
  const of = (id: string): string => `/v1/artifacts/${encodeURIComponent(id)}`;
  if (action === 'list') {
    const found = await hubRequest('GET', `/v1/artifacts?workspace=${encodeURIComponent(first)}`, null);
    printJson(listField(found, 'artifacts'));
  } else if (action === 'publish') {
    const html = readFileSync(second, 'utf8');
    if (utf8Length(html) > LIMITS.artifact) throw new Error('HTML は 1MB までです');
    const name = options.values.get('--name') ?? basename(second).replace(/\.html?$/i, '');
    const id = options.values.get('--id') ?? '';
    const done = await hubRequest('POST', '/v1/artifacts', { workspace: first, id, name, html });
    console.log(textField(done, 'id'));
  } else if (action === 'get') {
    const raw = textField(await hubRequest('GET', of(first), null), 'html');
    // 端末に出すときは、他の人が書いた制御文字で端末を操作させない
    process.stdout.write(process.stdout.isTTY === true ? visible(raw) : raw);
  } else if (action === 'errors') {
    printJson(await hubRequest('GET', `${of(first)}/errors`, null));
  } else if (action === 'state') {
    printJson(field(await hubRequest('GET', `${of(first)}/state`, null), 'state'));
  } else if (action === 'db') {
    const done = await hubRequest('POST', `${of(first)}/db`, { request: second });
    const result = textField(done, 'result');
    console.log(process.stdout.isTTY === true ? visible(result) : result);
  } else if (action === 'set') {
    if (second === '') throw new Error(USAGE);
    await hubRequest('POST', `${of(first)}/state`, { key: second, value: third ?? null });
  } else throw new Error(USAGE);
}

function showLog(args: readonly string[]): void {
  const options = parseArgs(args, ['-n'], []);
  only(options, 0);
  const count = Number(options.values.get('-n') ?? '20');
  if (!Number.isInteger(count) || count <= 0) throw new Error('-n は 1 以上の整数にしてください');
  const arrows: Record<string, string> = { recv: '受信', send: '送信', done: '完了' };
  for (const entry of readRecords(homeDir(), count)) {
    const event = textField(entry, 'event');
    const failed = field(entry, 'ok') === false ? '（失敗）' : '';
    const kind = textField(entry, 'kind') === 'reply' ? '返信' : '依頼';
    console.log(
      `${textField(entry, 'at')} ${arrows[event] ?? event} ${kind}${failed} ` +
        `${textField(entry, 'from')} → ${textField(entry, 'to')} ${textField(entry, 'id')}`,
    );
    const body = textField(entry, 'body');
    // 他の PC から来た文字で、端末を操作させない
    if (body !== '') console.log(`  ${visible(body).replace(/\n/g, '\n  ')}`);
    for (const name of listField(entry, 'files')) if (typeof name === 'string') console.log(`  添付：${visible(name)}`);
  }
}

const xml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** launchd の plist（登録は利用者が launchctl で行う） */
function plist(args: readonly string[]): void {
  only(parseArgs(args, [], []), 0);
  const home = homeDir();
  const variables: string[][] = [];
  const path = process.env.PATH;
  // launchd の PATH は短いので、いまのシェルのものを持っていく
  if (path !== undefined && path !== '') variables.push(['PATH', path]);
  if (process.env.SYMPATHY_HOME) variables.push(['SYMPATHY_HOME', home]);
  const program = [...selfCommand(), 'daemon'].map((a) => `    <string>${xml(a)}</string>`).join('\n');
  const environment = variables
    .map((v) => `    <key>${xml(v[0] ?? '')}</key>\n    <string>${xml(v[1] ?? '')}</string>`)
    .join('\n');
  const log = xml(`${home}/daemon.log`);
  console.log(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>dev.sympathy.daemon</string>
  <key>ProgramArguments</key>
  <array>
${program}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${environment}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>30</integer>
  <key>StandardOutPath</key>
  <string>${log}</string>
  <key>StandardErrorPath</key>
  <string>${log}</string>
</dict>
</plist>`);
}

export async function runCli(command: string, args: readonly string[]): Promise<void> {
  try {
    if (command === 'login') await login(args);
    else if (command === 'add') await add(args);
    else if (command === 'remove') await remove(args);
    else if (command === 'list') list(args);
    else if (command === 'status') await status(args);
    else if (command === 'peers') await peers(args);
    else if (command === 'send') await send(args);
    else if (command === 'inbox') await inbox(args);
    else if (command === 'workspaces') await workspaces(args);
    else if (command === 'workspace') await workspace(args, hubRequest, '/v1/workspaces');
    else if (command === 'session') await session(args, hubRequest, '/v1/workspaces');
    else if (command === 'admin') await admin(args);
    else if (command === 'artifact') await artifact(args);
    else if (command === 'log') showLog(args);
    else if (command === 'access-token') await accessToken(args);
    else if (command === 'claude-token') await claudeToken(args);
    else if (command === 'service' && args[0] === 'plist') plist(args.slice(1));
    else throw new Error(USAGE);
  } catch (e) {
    console.error(messageOf(e));
    process.exitCode = 1;
  }
}
