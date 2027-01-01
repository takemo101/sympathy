// この端末の設定：キーとトークンの保存、プロジェクトの登録、launchd への登録の用意。

import { realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, resolve } from 'node:path';
import { AGENTS, isAgentKind, isName, LIMITS } from '../../shared/protocol.ts';
import { sandboxable } from './acp/sandbox.ts';
import { only, parseArgs } from './cli-args.ts';
import { reloadDaemon } from './cli-client.ts';
import { readSecretLine } from './cli-io.ts';
import { isKey, isTokenPart, loadConfig, normalizeHubUrl, type Project, saveConfig } from './config.ts';
import { ensureHome, homeDir, selfCommand } from './files.ts';

export async function login(args: readonly string[]): Promise<void> {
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

export async function accessToken(args: readonly string[]): Promise<void> {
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

export async function claudeToken(args: readonly string[]): Promise<void> {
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

export async function add(args: readonly string[]): Promise<void> {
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

export async function remove(args: readonly string[]): Promise<void> {
  const [name = ''] = only(parseArgs(args, [], []), 1);
  const home = ensureHome();
  const config = loadConfig(home);
  const projects = config.projects.filter((p) => p.name !== name);
  if (projects.length === config.projects.length) throw new Error(`${name} は登録されていません`);
  saveConfig(home, { ...config, projects });
  await reloadDaemon(home);
  console.log(`${name} の登録を消しました`);
}

export function list(args: readonly string[]): void {
  only(parseArgs(args, [], []), 0);
  for (const p of loadConfig(ensureHome()).projects)
    console.log(`${p.name}\t${p.agent}\t${p.access}\t${p.path}${p.description === '' ? '' : `\t${p.description}`}`);
}

const xml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** launchd の plist（登録は利用者が launchctl で行う） */
export function plist(args: readonly string[]): void {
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
