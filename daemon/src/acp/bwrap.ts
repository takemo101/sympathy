// Linux の OS の制限（bubblewrap）の引数。後のマウントが、前のマウントを覆う。
// ファイル全体は読み取り専用にして、書ける所を開け、秘密は空のものをかぶせる。
// まだ存在しない名前の作成は禁じられない（ADR-0035）。

import {
  closeSync,
  constants,
  type Dirent,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { errorCode } from '../files.ts';
import { isWithin } from '../paths.ts';
import { AGENT_FILES, AGENT_HOMES, CREDENTIAL_DIRS, DAEMON_DIRS, PROTECTED_NAME } from './places.ts';
import { isSecretPath } from './secrets.ts';
import type { SandboxSpec } from './spec.ts';

/** PATH から探さない（プロジェクトに置かれたものを起こさない） */
export const BWRAP = '/usr/bin/bwrap';

const ISOLATE = ['--die-with-parent', '--new-session'];
/** 専用の空のものにする。共有の場所のソケット（tmux・D-Bus・systemd・Docker）は、制限の外で動かす口になる */
const PRIVATE_DIRS = ['/tmp', '/var/tmp', '/run'];
/** 専用のマウント（proc・dev・sys） */
const OWN_MOUNTS = ['/proc', '/dev', '/sys'];
/** 画面・D-Bus・SSH エージェントにつなぐ手がかりは渡さない */
const UNSET = [
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'XAUTHORITY',
  'DBUS_SESSION_BUS_ADDRESS',
  'XDG_RUNTIME_DIR',
  'SSH_AUTH_SOCK',
];
/** `gitdir:` を書いたファイルの、読む上限 */
const GITFILE_MAX = 4096;
/** 守る対象がこれより多いと、引数に書ききれない（起こさない） */
const MAX_MOUNTS = 2000;

const stat = (path: string) => statSync(path, { throwIfNoEntry: false });

/** マウントはリンクの先に当てる。無ければ null */
function real(path: string): string | null {
  try {
    return realpathSync(path);
  } catch (e) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(errorCode(e))) return null;
    throw e;
  }
}

function entriesOf(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    // 読めないものは、制限の中のエージェントも読めない
    if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(errorCode(e))) return [];
    throw e;
  }
}

/** 中身を読ませない：フォルダは空の tmpfs、ファイルは /dev/null をかぶせる */
function mask(args: string[], path: string): void {
  const target = real(path);
  if (target === null) return;
  if (stat(target)?.isDirectory() === true) args.push('--tmpfs', target);
  else args.push('--ro-bind', '/dev/null', target);
}

interface Found {
  /** 読ませないもの */
  readonly secrets: string[];
  /** 書かせないもの */
  readonly guarded: string[];
  /** 中の git のフォルダ（中の config と hooks を守り、名前を替えさせない） */
  readonly gits: string[];
}

/** ふつうのファイルの、先頭の `max` バイトまで（調べた後に大きくされても、それ以上は読まない） */
function head(path: string, max: number): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) return '';
    const buffer = Buffer.alloc(max);
    return buffer.toString('utf8', 0, readSync(fd, buffer, 0, max, 0));
  } finally {
    closeSync(fd);
  }
}

/**
 * git のフォルダの、後から実行されるもの（config と hooks）。hooks は、無ければ作ってから守る（作らせないため）。
 * リンクや `gitdir:` の先がプロジェクトの外なら、読みも作りもしない（外は、もともと書けないか見えない）
 */
function guardGit(root: string, path: string, found: Found, create: boolean): void {
  const git = real(path);
  if (git === null || !isWithin(root, git) || found.gits.includes(git)) return;
  const info = stat(git);
  if (info?.isDirectory() !== true) {
    // `gitdir:` を書いたファイル（worktree・サブモジュール）は、指す先を替えさせず、指す先の git のフォルダも守る。
    // エージェントが書けるので、大きいものは読まない
    found.guarded.push(git);
    const target = /^gitdir:[ \t]*(.+)$/m.exec(head(git, GITFILE_MAX))?.[1];
    if (target === undefined) return;
    const pointed = resolve(dirname(git), target.trim());
    // git のフォルダでないもの（別の `gitdir:` ファイルなど）はたどらない
    if (stat(join(pointed, 'HEAD')) !== undefined) guardGit(root, pointed, found, create);
    return;
  }
  found.gits.push(git);
  for (const name of ['config', 'config.worktree'])
    if (stat(join(git, name)) !== undefined) found.guarded.push(join(git, name));
  const hooks = join(git, 'hooks');
  if (create && lstatSync(hooks, { throwIfNoEntry: false }) === undefined) mkdirSync(hooks);
  if (stat(hooks) !== undefined) found.guarded.push(hooks);
  const modules = [join(git, 'modules')];
  for (const dir of modules) {
    const inner = real(dir);
    if (inner === null || !isWithin(root, inner)) continue;
    for (const entry of entriesOf(inner)) {
      if (!entry.isDirectory()) continue;
      const module = join(inner, entry.name);
      // サブモジュールの名前に `/` があると、深い所に git のフォルダがある
      if (stat(join(module, 'HEAD')) !== undefined) guardGit(root, module, found, create);
      else modules.push(module);
    }
  }
}

/**
 * プロジェクトの中の秘密と、守る設定。`node_modules` の中は見ない（パッケージの中のものは、利用者のものではない）。
 * リンクの名前は、先がプロジェクトの中なら、先を守る
 */
function scan(root: string, write: boolean): Found {
  const found: Found = { secrets: [], guarded: [], gits: [] };
  const queue = [root];
  for (const dir of queue) {
    for (const entry of entriesOf(dir)) {
      const name = entry.name.toLowerCase();
      let path = join(dir, entry.name);
      const secret = isSecretPath(name);
      const guarded = PROTECTED_NAME.test(name);
      if (entry.isSymbolicLink()) {
        const target = real(path);
        if (target === null || !isWithin(root, target) || !(secret || guarded || name === '.git')) continue;
        path = target;
      }
      if (secret) {
        found.secrets.push(path);
        continue;
      }
      if (guarded) found.guarded.push(path);
      else if (name === '.git') guardGit(root, path, found, write);
      // 守るフォルダや git のフォルダの中の秘密も、読ませない。git の物体の置き場には、名前で分かる秘密はない
      if (entry.isDirectory() && name !== 'node_modules' && !(name === 'objects' && found.gits.includes(dir)))
        queue.push(path);
    }
  }
  return found;
}

/**
 * リンクをたどった先が、プロジェクトの中のものだけ。エージェントが仕込んだリンク（`.git/hooks` → `/tmp` など）の先を
 * マウントすると、隠した場所が中から見える
 */
function inside(root: string, paths: readonly string[]): string[] {
  return paths.flatMap((path) => {
    const target = real(path);
    return target !== null && isWithin(root, target) ? [target] : [];
  });
}

/**
 * プロジェクトの中を守るマウント。親から順に並べる（後の親は、前の子を覆ってしまう）。
 * write では、守るものを抱えるフォルダを自分自身にかぶせてマウントにする（マウントは名前を替えられない）
 */
function projectMounts(root: string, write: boolean): string[] {
  const scanned = scan(root, write);
  const found = {
    secrets: inside(root, scanned.secrets),
    guarded: inside(root, scanned.guarded),
    gits: inside(root, scanned.gits),
  };
  const mounts = new Map<string, string[]>();
  const covered = (path: string): boolean =>
    [...found.guarded, ...found.secrets].some((p) => p !== path && isWithin(p, path));
  if (write) {
    for (const path of [...found.secrets, ...found.guarded, ...found.gits])
      for (let up = path; up !== root && isWithin(root, up); up = dirname(up))
        // 読み取り専用の中を、書ける形でかぶせ直さない
        if (!covered(up)) mounts.set(up, ['--bind', up, up]);
    for (const path of found.guarded) mounts.set(path, ['--ro-bind', path, path]);
  }
  for (const path of found.secrets) {
    const args: string[] = [];
    mask(args, path);
    mounts.set(path, args);
  }
  if (mounts.size > MAX_MOUNTS)
    throw new Error('守る対象（秘密らしいファイル・設定・git のフォルダ）が多すぎて、OS の制限をかけられません');
  return [...mounts.keys()].sort((a, b) => a.length - b.length).flatMap((path) => mounts.get(path) ?? []);
}

/** 後から開けるマウントが、専用の場所（一時フォルダ・/run・/proc など）を覆わないことを確かめて返す */
function exposed(path: string): string {
  const target = real(path) ?? path;
  if ([...PRIVATE_DIRS, ...OWN_MOUNTS].some((dir) => isWithin(dir, target) || isWithin(target, dir)))
    throw new Error('エージェントの記録の場所が、一時フォルダや /run・/proc を指しています。リンクを確かめてください');
  return path;
}

/** 自分の記録と認証。フォルダは作って開ける。ファイルは、いまある同じ頭のものだけ（差し替えの保存はできない） */
function stateMounts(spec: SandboxSpec, home: string): string[] {
  const args: string[] = [];
  for (const dir of spec.stateDirs) {
    const path = join(home, dir);
    mkdirSync(path, { recursive: true });
    const target = exposed(real(path) ?? path);
    args.push('--bind', target, target);
    // 全部の会話を開くと、後から作られる会話のメモリを守れない
    if (dir === '.claude/projects')
      throw new Error('登録の場所の名前が長すぎて、claude の記録の場所を分けられません。短い場所に登録してください');
    // Claude が次の会話で指示として読むメモリは、書かせない
    if (dirname(dir) === '.claude/projects') {
      const memory = join(target, 'memory');
      // 前の会話がリンクに替えていたら、その先に作らない
      if (lstatSync(memory, { throwIfNoEntry: false })?.isSymbolicLink() === true)
        throw new Error('claude のメモリの場所がリンクになっています。確かめて消してください');
      mkdirSync(memory, { recursive: true });
      args.push('--ro-bind', memory, memory);
    }
  }
  for (const file of spec.stateFiles) {
    const dir = join(home, dirname(file));
    for (const entry of entriesOf(dir)) {
      if (!entry.name.startsWith(basename(file)) || !(entry.isFile() || entry.isDirectory())) continue;
      const path = exposed(join(dir, entry.name));
      args.push('--bind', path, path);
    }
  }
  return args;
}

/** この制限で守れない登録先なら、その理由（`sympathy add` と、起こすときに確かめる） */
export function unusableRoot(root: string, userHome: string): string | null {
  // プロジェクトのマウントが専用の一時フォルダや /proc を覆うか、その中のホストのものを戻すと、ソケットやプロセスが見える
  if ([...PRIVATE_DIRS, ...OWN_MOUNTS].some((dir) => isWithin(root, dir) || isWithin(dir, root)))
    return '/tmp・/var/tmp・/run・/proc・/dev・/sys の中や、それを含むフォルダは、Linux では使えません';
  const home = real(userHome) ?? userHome;
  // 中の置き場を読み取り専用にすると、エージェント自身の記録が書けない。まだ無い置き場も、後から作られる
  const places = [...AGENT_HOMES, ...AGENT_FILES].map((place) => real(join(home, place)) ?? join(home, place));
  if (places.some((place) => isWithin(root, place)))
    return 'エージェントの置き場を含むフォルダは、Linux では使えません';
  return null;
}

/** `programs` は、中で起こす実行ファイル（専用の一時フォルダの下にあると見えないので、そのファイルは戻す） */
export function bwrapArgs(spec: SandboxSpec, programs: readonly string[]): string[] {
  const home = real(spec.userHome) ?? spec.userHome;
  const root = spec.root;
  const write = spec.access === 'write';
  const unusable = unusableRoot(root, home);
  if (unusable !== null) throw new Error(unusable);
  const args = [...ISOLATE, '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--unshare-cgroup-try'];
  args.push('--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc');
  for (const dir of PRIVATE_DIRS) if (stat(dir) !== undefined) args.push('--tmpfs', dir);
  for (const name of UNSET) args.push('--unsetenv', name);
  // /etc/resolv.conf の先が /run にあると、名前解決ができなくなる
  const resolver = real('/etc/resolv.conf');
  if (resolver !== null && PRIVATE_DIRS.some((d) => isWithin(d, resolver))) args.push('--ro-bind', resolver, resolver);
  // 起こすファイルだけを戻す（同じフォルダのものは見せない）
  for (const program of programs) {
    if (!isAbsolute(program) || !PRIVATE_DIRS.some((d) => isWithin(d, program))) continue;
    const file = real(program);
    if (file !== null && stat(file)?.isFile() === true) args.push('--ro-bind', file, program);
  }
  const state = stateMounts(spec, home);
  // エージェントの置き場の中のプロジェクトは、write でも書かせない
  const places = [...AGENT_HOMES, ...AGENT_FILES].flatMap((place) => real(join(home, place)) ?? []);
  const writableRoot = write && !places.some((path) => isWithin(path, root));
  args.push(writableRoot ? '--bind' : '--ro-bind', root, root, ...state);
  // 記録の場所と重なっていても、書けないプロジェクトは書かせない
  if (!writableRoot) args.push('--ro-bind', root, root);
  args.push(...projectMounts(root, writableRoot));
  // config.json（キー・CLI の合言葉）と、ほかのプロジェクトのもの。`sympathy mcp` がつなぐソケットだけ戻す
  args.push('--tmpfs', spec.privateDir);
  const socket = join(spec.privateDir, 'daemon.sock');
  if (stat(socket) !== undefined) args.push('--ro-bind', socket, socket);
  for (const dir of spec.readable) {
    // 後から受け取るファイルも見えるように、フォルダを先に作る
    if (stat(dir) === undefined) mkdirSync(dir, { recursive: true, mode: 0o700 });
    args.push('--ro-bind', dir, dir);
  }
  for (const dir of spec.writable) args.push('--bind', dir, dir);
  // 起こした後に利用者が常駐を起こしても、つながせないように、置き場を先に作って覆う（`Library` は macOS のもの）
  for (const dir of DAEMON_DIRS)
    if (!dir.startsWith('Library/') && stat(join(home, dir)) === undefined)
      mkdirSync(join(home, dir), { recursive: true, mode: 0o700 });
  // `.local/share/keyrings` は Linux の鍵束
  for (const dir of [...CREDENTIAL_DIRS, ...DAEMON_DIRS, '.local/share/keyrings', '.Xauthority', '.ICEauthority'])
    mask(args, join(home, dir));
  return args;
}

/** `$1` を開き、開いたものの実の場所を NUL で終えて出し、`y` が来てから `$2` に `$3` 塊まで写す */
const READ_OPENED = [
  '[ -f "$1" ] || exit 1',
  'exec 3< "$1" || exit 1',
  'readlink -z "/proc/$$/fd/3" || exit 1',
  'read -r answer && [ "$answer" = y ] && [ -f "/proc/$$/fd/3" ] || exit 1',
  'exec /bin/dd of="$2" bs=1048576 count="$3" <&3',
].join('\n');

/**
 * 添付を写し取るプロセス。常駐は、確認のあとで差し替えられたかもしれないものを自分で開かない：子が開いて実の場所を
 * 出し、常駐が承認するまで中身を読まない。デバイスは開けず（マウントは nodev）、ネットワークはなく、書けるのは
 * 写し先（先に作っておく）だけ
 */
export function bwrapReader(source: string, destination: string, blocks: number): { command: string; args: string[] } {
  const mounts = ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--bind', destination, destination];
  const read = ['/bin/sh', '-c', READ_OPENED, 'sh', source, destination, String(blocks)];
  return { command: BWRAP, args: [...ISOLATE, '--unshare-all', ...mounts, '--', ...read] };
}
