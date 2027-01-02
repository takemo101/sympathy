// Linux の OS の制限（bubblewrap）の引数。後のマウントが、前のマウントを覆う。
// ファイル全体は読み取り専用にして、書ける所を開け、秘密は空のものをかぶせる。
// まだ存在しない名前の作成は禁じられない（ADR-0035）。

import { type Dirent, lstatSync, mkdirSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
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
/** 画面・D-Bus・SSH エージェントにつなぐ手がかりは渡さない */
const UNSET = [
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'XAUTHORITY',
  'DBUS_SESSION_BUS_ADDRESS',
  'XDG_RUNTIME_DIR',
  'SSH_AUTH_SOCK',
];
/** 守る対象がこれより多いと、引数に書ききれない（起こさない） */
const MAX_MOUNTS = 4000;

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

/** git のフォルダの中の、後から実行されるもの。hooks は、無ければ作ってから守る（作らせないため） */
function guardGit(git: string, found: Found, create: boolean): void {
  for (const name of ['config', 'config.worktree'])
    if (stat(join(git, name)) !== undefined) found.guarded.push(join(git, name));
  const hooks = join(git, 'hooks');
  if (create && stat(hooks) === undefined) mkdirSync(hooks);
  if (stat(hooks) !== undefined) found.guarded.push(hooks);
  const modules = [join(git, 'modules')];
  for (const dir of modules) {
    for (const entry of entriesOf(dir)) {
      if (!entry.isDirectory()) continue;
      const path = join(dir, entry.name);
      // サブモジュールの名前に `/` があると、深い所に git のフォルダがある
      if (stat(join(path, 'HEAD')) !== undefined) guardGit(path, found, create);
      else modules.push(path);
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
      if (secret) found.secrets.push(path);
      else if (guarded) found.guarded.push(path);
      else if (name === '.git') {
        // `gitdir:` を書いたファイル（worktree・サブモジュール）は、指す先を替えさせない
        if (stat(path)?.isDirectory() !== true) found.guarded.push(path);
        else {
          found.gits.push(path);
          guardGit(path, found, write);
        }
        continue;
      }
      // 守るフォルダの中の秘密も、読ませない
      if (entry.isDirectory() && !secret && name !== 'node_modules') queue.push(path);
    }
    if (found.secrets.length + found.guarded.length + found.gits.length > MAX_MOUNTS)
      throw new Error('守る対象（秘密らしいファイル・設定・git のフォルダ）が多すぎて、OS の制限をかけられません');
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
 * write では、守るものを抱えるフォルダを自分自身にかぶせてマウントにする（マウントは名前を替えられない）。
 * `places` は、プロジェクトの中にある（リンクで置いた）エージェントの置き場
 */
function projectMounts(root: string, write: boolean, places: readonly string[]): string[] {
  const scanned = scan(root, write);
  const found = {
    secrets: inside(root, scanned.secrets),
    guarded: [...inside(root, scanned.guarded), ...places],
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
  return [...mounts.keys()].sort((a, b) => a.length - b.length).flatMap((path) => mounts.get(path) ?? []);
}

/** 自分の記録と認証。フォルダは作って開ける。ファイルは、いまある同じ頭のものだけ（差し替えの保存はできない） */
function stateMounts(spec: SandboxSpec, home: string): string[] {
  const args: string[] = [];
  for (const dir of spec.stateDirs) {
    const path = join(home, dir);
    mkdirSync(path, { recursive: true });
    const target = real(path) ?? path;
    args.push('--bind', target, target);
    // Claude が次の会話で指示として読むメモリは、書かせない
    if (dir === '.claude/projects' || dirname(dir) === '.claude/projects') {
      const projects =
        dir === '.claude/projects'
          ? entriesOf(target)
              .filter((e) => e.isDirectory())
              .map((e) => join(target, e.name))
          : [target];
      for (const project of projects) {
        const memory = join(project, 'memory');
        mkdirSync(memory, { recursive: true });
        args.push('--ro-bind', memory, memory);
      }
    }
  }
  for (const file of spec.stateFiles) {
    const dir = join(home, dirname(file));
    for (const entry of entriesOf(dir)) {
      if (!entry.name.startsWith(basename(file)) || !(entry.isFile() || entry.isDirectory())) continue;
      const path = join(dir, entry.name);
      args.push('--bind', path, path);
    }
  }
  return args;
}

/** `programs` は、中で起こすもの（専用の一時フォルダの下にあると見えないので、その場所は戻す） */
export function bwrapArgs(spec: SandboxSpec, programs: readonly string[]): string[] {
  const home = real(spec.userHome) ?? spec.userHome;
  const root = spec.root;
  const write = spec.access === 'write';
  const args = [...ISOLATE, '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--unshare-cgroup-try'];
  args.push('--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc');
  for (const dir of PRIVATE_DIRS) if (stat(dir) !== undefined) args.push('--tmpfs', dir);
  for (const name of UNSET) args.push('--unsetenv', name);
  // /etc/resolv.conf の先が /run にあると、名前解決ができなくなる
  const resolver = real('/etc/resolv.conf');
  if (resolver !== null && PRIVATE_DIRS.some((d) => isWithin(d, resolver))) args.push('--ro-bind', resolver, resolver);
  for (const program of programs) {
    if (!PRIVATE_DIRS.some((d) => program !== d && isWithin(d, program))) continue;
    const folder = real(dirname(program));
    if (folder !== null) args.push('--ro-bind', folder, folder);
  }
  // プロジェクトとエージェントの置き場が重なっていたら、置き場の方を守る
  const places = [...AGENT_HOMES, ...AGENT_FILES].flatMap((place) => real(join(home, place)) ?? []);
  const inPlace = places.some((path) => isWithin(path, root));
  const writableRoot = write && !inPlace;
  args.push(writableRoot ? '--bind' : '--ro-bind', root, root);
  args.push(...stateMounts(spec, home));
  // 記録の場所と重なっていても、read のプロジェクトは書かせない
  if (!write) args.push('--ro-bind', root, root);
  args.push(
    ...projectMounts(
      root,
      writableRoot,
      places.filter((path) => isWithin(root, path)),
    ),
  );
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
  for (const dir of [...CREDENTIAL_DIRS, ...DAEMON_DIRS, '.Xauthority', '.ICEauthority']) mask(args, join(home, dir));
  return args;
}

/** システムの実行に要る場所。`/bin` などがリンクのディストリビューションでは、リンクのまま作る */
const SYSTEM_DIRS = ['/usr', '/bin', '/sbin', '/lib', '/lib64'];

/** 添付を写し取る dd の制限：プロジェクトと写し先だけが見え、ネットワークはない */
export function bwrapReaderArgs(root: string, destination: string): string[] {
  const args = [...ISOLATE, '--unshare-all'];
  for (const dir of SYSTEM_DIRS) {
    const info = lstatSync(dir, { throwIfNoEntry: false });
    if (info === undefined) continue;
    if (info.isSymbolicLink()) args.push('--symlink', readlinkSync(dir), dir);
    else args.push('--ro-bind', dir, dir);
  }
  args.push('--ro-bind', root, root);
  const found = scan(root, false);
  for (const path of [...found.secrets, ...found.gits]) mask(args, path);
  args.push('--bind', destination, destination);
  return args;
}
