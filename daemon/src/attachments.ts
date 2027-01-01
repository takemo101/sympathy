// 添えるファイル（F13）：プロジェクトのファイルを OS の制限の中で写し取り、受け取ったものを
// SYMPATHY_HOME/inbox に置いて、古いものを消す。ハブとの受け渡しは hub.ts。

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { type FileRef, isFileName, LIMITS, type Message } from '../../shared/protocol.ts';
import { isSecretPath } from './acp/permission.ts';
import { readerRules, SANDBOX_EXEC } from './acp/sandbox.ts';
import type { ServiceToken } from './config.ts';
import { errorCode } from './files.ts';
import { downloadFile } from './hub.ts';
import { IpcError } from './ipc.ts';
import { messageOf } from './json.ts';

const COPY_MS = 120_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const TOO_LARGE = `1 ファイルは ${String(LIMITS.file / 1024 / 1024)}MB までです`;

/** プロジェクトの受け取ったファイルの置き場。エージェントは読めるが書けない */
export const inboxDir = (home: string, project: string): string => join(home, 'inbox', project);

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
  if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside))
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

/** 確かめたファイルの中身。指定の場所は、readerRules の中の dd だけが読む */
export async function readAttachment(root: string, home: string, file: string): Promise<Uint8Array<ArrayBuffer>> {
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

/** 取り寄せた結果。path が null なら、why が理由 */
export interface Received {
  readonly ref: FileRef;
  readonly path: string | null;
  readonly why: string;
}

/** 同じ名前があれば `-2` のように分ける（大文字小文字だけの違いも、macOS では同じ名前） */
function saveAs(dir: string, name: string, bytes: Uint8Array): string {
  const extension = extname(name);
  const stem = name.slice(0, name.length - extension.length);
  for (let n = 1; ; n += 1) {
    const path = join(dir, n === 1 ? name : `${stem}-${String(n)}${extension}`);
    try {
      writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
      return path;
    } catch (e) {
      if (errorCode(e) !== 'EEXIST') throw e;
    }
  }
}

/** メッセージのファイルを inbox/<project>/<id>/ に取り寄せる。失敗は結果に書いて、続ける */
export async function receiveFiles(
  hub: string,
  key: string,
  access: ServiceToken | null,
  home: string,
  project: string,
  message: Message,
): Promise<Received[]> {
  const dir = join(inboxDir(home, project), message.id);
  const received: Received[] = [];
  for (const ref of message.files) {
    try {
      if (ref.size > LIMITS.file) throw new Error('大きすぎます');
      const bytes = await downloadFile(hub, key, access, ref.id);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      received.push({ ref, path: saveAs(dir, ref.name, bytes), why: '' });
    } catch (e) {
      received.push({ ref, path: null, why: messageOf(e) });
    }
  }
  return received;
}

function entries(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch (e) {
    // ENOTDIR は、Finder の `.DS_Store` のようなファイル
    if (errorCode(e) === 'ENOENT' || errorCode(e) === 'ENOTDIR') return [];
    throw e;
  }
}

/** 保管の日数を過ぎた受け取りを消す */
export function pruneInbox(home: string, now: number): void {
  const inbox = join(home, 'inbox');
  for (const project of entries(inbox)) {
    for (const message of entries(join(inbox, project))) {
      const dir = join(inbox, project, message);
      if (now - statSync(dir).mtimeMs > LIMITS.fileDays * DAY_MS) rmSync(dir, { recursive: true, force: true });
    }
  }
}
