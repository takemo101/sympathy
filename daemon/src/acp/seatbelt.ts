// macOS の OS の制限（Seatbelt。sandbox-exec）の規則。子プロセス（`sympathy mcp`・シェル）にも効く。
// rikai の app/src/server/acp/sandbox.ts を、F9 の表（read／write）に合わせたもの。後ろの規則が勝つ。
// ソケットへの接続はファイルの読み書きではないので、SYMPATHY_HOME を読めなくしても `sympathy mcp` は届く。

import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { errorCode } from '../files.ts';
import {
  AGENT_FILES,
  AGENT_HOMES,
  AGENT_PATHS,
  CREDENTIAL_DIRS,
  DAEMON_DIRS,
  entriesOf,
  PROTECTED_GROUPS,
  PROTECTED_NAME,
} from './places.ts';
import { globPattern, isSecretPath, SECRET_DIR_NAMES, SECRET_GLOBS } from './secrets.ts';
import { type SandboxSpec, sandboxable } from './spec.ts';

export const SANDBOX_EXEC = '/usr/bin/sandbox-exec';

const quoted = (p: string): string => `"${p.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
/** `p` で始まる場所の正規表現。`rest` は、その続きの型 */
const startsWith = (p: string, rest = ''): string => {
  if (!sandboxable(p)) throw new Error(`OS の制限の規則に入れられない場所です: ${JSON.stringify(p)}`);
  return `(regex #"^${p.replace(/[\\.+*?()[\]{}|^$]/g, '\\$&')}${rest}")`;
};

/** Seatbelt はリンクをたどった先の場所で当てるので、規則も実パスで書く（まだ無ければ、そのまま） */
function realOf(p: string): string {
  try {
    return realpathSync(p);
  } catch (e) {
    if (errorCode(e) !== 'ENOENT') throw e;
    return p;
  }
}

/** 正規表現の型を、大文字小文字を区別しないものに（macOS のファイル名は区別しない。Seatbelt に指定は無い） */
function anyCase(pattern: string): string {
  let out = '';
  let escaped = false;
  for (const c of pattern) {
    const upper = c.toUpperCase();
    out += !escaped && c !== upper ? `[${c}${upper}]` : c;
    escaped = !escaped && c === '\\';
  }
  return out;
}

const secretNames = (globs: readonly string[]): string => anyCase(globs.map((g) => globPattern(g, '[^/]*')).join('|'));

const SECRET_FILES = `/(${secretNames(SECRET_GLOBS)})$`;
const SECRET_DIRS = `/(${secretNames(SECRET_DIR_NAMES)})(/|$)`;

/** git の中身。添えるファイルとして読ませない */
const GIT_DIRS = anyCase('/\\.git(/|$)');

/** ホームの下の、上の置き場（大文字小文字を区別しない） */
const AGENT_PLACES = `/((${anyCase(AGENT_HOMES.join('|').toLowerCase().replace(/\./g, '\\.'))})(/|$)|(${anyCase(
  AGENT_FILES.join('|').toLowerCase().replace(/\./g, '\\.'),
)}))`;

/** 制限の外で後から実行・読み込みされる設定。深さを問わない */
const PROTECTED: readonly string[] = [
  ...PROTECTED_GROUPS.map((names) => `/(${names})(/|$)`),
  // 入れ物ごと名前を替えて、中を書いてから戻す抜け道を塞ぐ
  '/\\.git$',
  '/\\.git/modules(/[^/]+)?$',
  '/\\.git/(modules/.+/)?(config|config\\.worktree)$',
  '/\\.git/(modules/.+/)?hooks(/|$)',
].map(anyCase);

/** これより多いと、1 つずつ書かずに、プロジェクトのすべてのフォルダの名前を替えさせない（引数の長さに限りがある） */
const MAX_HOLDERS = 2000;

/** `path` の上のフォルダ（`stop` と `/` は含めない）を足す */
function above(path: string, stop: string, into: Set<string>): void {
  for (let up = dirname(path); up !== stop && up !== '/'; up = dirname(up)) into.add(up);
}

/**
 * プロジェクトの中の、守るもの（設定・秘密）を抱えるフォルダ。Seatbelt は操作した場所の名前だけを見るので、
 * 抱えるフォルダの名前を替えられると、中の規則が当たらなくなる。多すぎるときは null。
 * `node_modules` の中は数えない（パッケージの中の設定は、利用者のものではない）
 */
function holders(root: string): string[] | null {
  const held = new Set<string>();
  const queue = [root];
  for (let i = 0; i < queue.length; i += 1) {
    const dir = queue[i] ?? '';
    // サブモジュールの git の中身。名前に `/` があると、深い所に config がある
    const inModules = dir.includes('/.git/modules');
    for (const entry of entriesOf(dir)) {
      const name = entry.name.toLowerCase();
      const path = join(dir, entry.name);
      const guarded =
        PROTECTED_NAME.test(name) || isSecretPath(name) || (inModules && (name === 'config' || name === 'hooks'));
      if (guarded || name === '.git') {
        above(path, root, held);
        if (name === '.git' && entry.isDirectory()) queue.push(join(path, 'modules'));
      } else if (entry.isDirectory() && name !== 'node_modules' && !(inModules && name === 'objects')) {
        queue.push(path);
      }
    }
    if (held.size > MAX_HOLDERS) return null;
  }
  const found = [...held];
  return found.every(sandboxable) ? found : null;
}

export function sandboxRules(spec: SandboxSpec): string {
  const home = realOf(spec.userHome);
  const inHome = (rel: string): string => realOf(join(home, rel));
  const root = quoted(spec.root);
  const within = (operation: string, pattern: string): string =>
    `(deny ${operation} (require-all (subpath ${root}) (regex #"${pattern}")))`;
  const keys = CREDENTIAL_DIRS.map((d) => `(subpath ${quoted(inHome(d))})`).join(' ');
  const temporary = [
    '(subpath "/private/var/folders")',
    '(subpath "/private/var/tmp")',
    '(subpath "/private/tmp")',
    ...['/dev/null', '/dev/tty', '/dev/dtracehelper', '/dev/ptmx'].map((f) => `(literal "${f}")`),
    '(regex #"^/dev/ttys[0-9]+$")',
  ].join(' ');
  // 名前で当てるほかに、リンクで別の所に置かれているものは、その実の場所も
  const places = AGENT_PATHS.map(inHome);
  const agents = [startsWith(home, AGENT_PLACES), ...places.map((p) => `(subpath ${quoted(p)})`)].join(' ');
  const stateDirs = spec.stateDirs.map(inHome);
  const state = [
    ...stateDirs.map((d) => `(subpath ${quoted(d)})`),
    ...spec.stateFiles.map((f) => startsWith(join(home, f))),
    ...spec.statePrefixes.map((p) => startsWith(p)),
  ];
  // Claude が次の会話で指示として読むメモリは、記録の場所の中にある
  const memory = startsWith(inHome('.claude/projects'), anyCase('/[^/]+/memory(/|$)'));

  // 名前を替えられると、規則の場所がずれるフォルダ
  const held = spec.access === 'write' ? holders(spec.root) : [];
  const own = [...stateDirs, ...spec.writable];
  const fixed = new Set<string>([...(held ?? []), ...own]);
  for (const path of [spec.root, spec.privateDir, ...places]) above(path, '/', fixed);
  const keepNames = [`(deny file-write-unlink ${[...fixed].map((p) => `(literal ${quoted(p)})`).join(' ')})`];
  if (held === null) keepNames.push(`(deny file-write-unlink (require-all (subpath ${root}) (vnode-type DIRECTORY)))`);

  return [
    '(version 1)',
    '(allow default)',
    // 制限の外でプロセスを起こさせない（`open`・Apple Event・launchd のジョブ）
    '(deny lsopen)',
    '(deny appleevent-send)',
    '(deny job-creation)',
    // クリップボードには、貼り付けるためにコピーした鍵が残る
    '(deny mach-lookup (global-name "com.apple.pasteboard.1"))',
    ...DAEMON_DIRS.map((d) => `(deny network-outbound (remote unix-socket (subpath ${quoted(inHome(d))})))`),
    // 別のプロジェクトの制限で起きた常駐にはつながせない（`sympathy mcp` のソケットは `db` の外）
    `(deny network-outbound (remote unix-socket (subpath ${quoted(join(spec.privateDir, 'db'))})))`,
    ...spec.writable.map((dir) => `(allow network-outbound (remote unix-socket (subpath ${quoted(dir)})))`),
    '(deny file-write*)',
    `(deny file-read* ${keys})`,
    `(allow file-write* ${temporary})`,
    ...(spec.access === 'write' ? [`(allow file-write* (subpath ${root}))`] : []),
    `(deny file-write* ${agents})`,
    ...(state.length === 0 ? [] : [`(allow file-write* ${state.join(' ')})`]),
    // プロジェクトが一時フォルダやエージェントの置き場の下にあっても、access の指定が勝つ
    ...(spec.access === 'write' ? [] : [`(deny file-write* (subpath ${root}))`]),
    `(deny file-write* ${memory})`,
    // config.json（キー・CLI の合言葉。一時ファイルも）と、記録・会話の ID
    `(deny file-read-data (subpath ${quoted(spec.privateDir)}))`,
    ...spec.readable.map((dir) => `(allow file-read-data (subpath ${quoted(dir)}))`),
    within('file-read-data', SECRET_FILES),
    within('file-read-data', SECRET_DIRS),
    `(deny file-write* (literal ${root}))`,
    ...PROTECTED.map((pattern) => within('file-write*', pattern)),
    ...keepNames,
    // リンクを置いて、利用者のエージェントに別のファイルを書かせない・次に開ける場所をずらさせない
    `(deny file-write-create (require-all (require-any ${[agents, ...own.map((d) => `(literal ${quoted(d)})`)].join(' ')}) (vnode-type SYMLINK)))`,
    // 名前の替え・ハードリンクで、読めないはずの中身を読ませない
    within('file-write*', SECRET_FILES),
    within('file-write*', SECRET_DIRS),
    `(deny file-write* (subpath ${quoted(spec.privateDir)}) ${keys})`,
    ...spec.readable.map((dir) => `(deny file-write* (subpath ${quoted(dir)}))`),
    ...spec.writable.map((dir) => `(allow file-read-data file-write* (subpath ${quoted(dir)}))`),
    '(allow pseudo-tty)',
  ].join('\n');
}

/**
 * 添えるファイルを写し取るプロセス（dd）の制限。常駐は制限の外で動くので、エージェントの指定した場所は、
 * これをかけて読む：Seatbelt はリンクをたどった先で当てるため、確認のあとで差し替えられても、
 * プロジェクトの外・秘密・.git は読めない。書けるのは写し先の 1 つだけ。
 */
function readerRules(root: string, privateDir: string, destination: string): string {
  const inRoot = quoted(root);
  const denied = [SECRET_FILES, SECRET_DIRS, GIT_DIRS].map(
    (pattern) => `(deny file-read-data (require-all (subpath ${inRoot}) (regex #"${pattern}")))`,
  );
  return [
    '(version 1)',
    '(allow default)',
    '(deny network*)',
    '(deny process-fork)',
    '(deny file-write*)',
    '(deny file-read-data)',
    // 起動には `/` を読めることが要る
    `(allow file-read-data (literal "/") (subpath ${inRoot}))`,
    ...denied,
    `(deny file-read-data (subpath ${quoted(privateDir)}))`,
    `(allow file-write* (literal ${quoted(destination)}))`,
  ].join('\n');
}

/** 添付を写し取るプロセス（上の制限をかけた dd）。`blocks` は写す上限の塊（1 MiB）の数 */
export function seatbeltReader(
  root: string,
  privateDir: string,
  source: string,
  destination: string,
  blocks: number,
): { command: string; args: string[] } {
  const read = ['/bin/dd', `if=${source}`, `of=${destination}`, 'bs=1048576', `count=${String(blocks)}`];
  return { command: SANDBOX_EXEC, args: ['-p', readerRules(root, privateDir, destination), ...read] };
}
