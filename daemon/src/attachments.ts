// 添えるファイル（F13）：プロジェクトのファイルを確かめて、OS の制限の中で写し取る。
// ハブとの受け渡しは hub-http.ts、受け取ったものは received-files.ts。

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
  rmSync,
  statSync,
} from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { isFileName, LIMITS } from '../../shared/protocol.ts';
import { readerRules, SANDBOX_EXEC } from './acp/seatbelt.ts';
import { isSecretPath } from './acp/secrets.ts';
import { IpcError } from './ipc.ts';
import { isWithin } from './paths.ts';

const COPY_MS = 120_000;
const TOO_LARGE = `1 ファイルは ${String(LIMITS.file / 1024 / 1024)}MB までです`;

export interface Attachment {
  /** 確かめたときの実パス */
  readonly file: string;
  readonly name: string;
}

/**
 * 添えてよいファイルかを確かめ、理由の分かる形で断る。これだけでは守れない（確認のあとで差し替えられる）ので、
 * 読むのは readAttachment の OS の制限の中だけ
 */
export function checkAttachment(root: string, path: string): Attachment {
  let file = '';
  let regular = false;
  let size = 0;
  try {
    file = realpathSync(resolve(root, path));
    const info = statSync(file);
    regular = info.isFile();
    size = info.size;
  } catch {
    throw new IpcError(404, `ファイルがありません：${path}`);
  }
  const inside = relative(root, file);
  if (inside === '' || !isWithin(root, file))
    throw new IpcError(403, `このプロジェクトの中のファイルだけ添えられます：${path}`);
  if (inside.split('/').some((part) => part.toLowerCase() === '.git'))
    throw new IpcError(403, `.git の中は添えられません：${path}`);
  if (isSecretPath(path) || isSecretPath(inside))
    throw new IpcError(403, `秘密らしいファイルは添えられません：${path}`);
  if (!regular) throw new IpcError(400, `通常のファイルではありません：${path}`);
  const name = basename(file);
  if (!isFileName(name))
    throw new IpcError(400, `この名前のファイルは添えられません（先頭が . のものや、長すぎる名前）：${path}`);
  if (size > LIMITS.file) throw new IpcError(413, `${TOO_LARGE}：${path}`);
  return { file, name };
}

/**
 * Linux：1 回だけ開き、開いたものの実の場所と種類を確かめて、同じ記述子から読む。確認のあとで途中のリンクや
 * 登録のフォルダが差し替えられても、確かめたものしか読まない
 */
function readOpened(root: string, file: string): Uint8Array<ArrayBuffer> {
  const refused = new IpcError(
    403,
    `読めませんでした（添えてよいファイルでないか、読み取りの権限がありません）：${file}`,
  );
  let fd: number;
  try {
    // 名前付きパイプに差し替えられても、開くところで止まらない
    fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch {
    throw refused;
  }
  try {
    const opened = readlinkSync(`/proc/self/fd/${String(fd)}`);
    const inside = relative(root, opened);
    // 消された後のもの（` (deleted)`）は、名前が確かめられない
    const attachable =
      inside !== '' &&
      isWithin(root, opened) &&
      !opened.endsWith(' (deleted)') &&
      !inside.split('/').some((part) => part.toLowerCase() === '.git') &&
      !isSecretPath(inside);
    const info = fstatSync(fd);
    if (!attachable || !info.isFile()) throw refused;
    if (info.size > LIMITS.file) throw new IpcError(413, `${TOO_LARGE}：${file}`);
    const bytes = new Uint8Array(info.size);
    let read = 0;
    while (read < bytes.length) {
      const count = readSync(fd, bytes, read, bytes.length - read, read);
      if (count === 0) break;
      read += count;
    }
    return bytes.subarray(0, read);
  } finally {
    closeSync(fd);
  }
}

/** 確かめたファイルの中身。指定の場所は、macOS では OS の制限の中の dd だけが読む */
export async function readAttachment(root: string, home: string, file: string): Promise<Uint8Array<ArrayBuffer>> {
  if (process.platform !== 'darwin') return readOpened(root, file);
  const dir = join(home, 'outbox');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const copy = join(dir, randomBytes(12).toString('hex'));
  try {
    // 上限より 1 塊多く写して、大きすぎるものを見分ける
    const blocks = LIMITS.file / (1024 * 1024) + 1;
    const child = spawn(
      SANDBOX_EXEC,
      [
        '-p',
        readerRules(root, home, copy),
        '/bin/dd',
        `if=${file}`,
        `of=${copy}`,
        'bs=1048576',
        `count=${String(blocks)}`,
      ],
      { env: {}, stdio: ['ignore', 'ignore', 'ignore'] },
    );
    // 名前付きパイプに差し替えられると、開くところで止まる
    const timer = setTimeout(() => child.kill('SIGKILL'), COPY_MS);
    const { promise, resolve: exited } = Promise.withResolvers<number | null>();
    child.on('error', () => exited(null));
    child.on('close', (code: number | null) => exited(code));
    const code = await promise;
    clearTimeout(timer);
    if (code !== 0) throw new IpcError(403, `読めませんでした（OS の制限の外か、読み取りの権限がありません）：${file}`);
    const bytes = readFileSync(copy);
    if (bytes.length > LIMITS.file) throw new IpcError(413, `${TOO_LARGE}：${file}`);
    return bytes;
  } finally {
    rmSync(copy, { force: true });
  }
}
