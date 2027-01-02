// 受け取ったファイルの置き場（SYMPATHY_HOME/inbox）の持ち主：配達の添付は <project>/<id>/、
// 受信箱と手元の MCP の添付は <id>/ に保存して、古いものを消す。

import { mkdirSync, readdirSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { type FileRef, LIMITS, type Message } from '../../shared/protocol.ts';
import { loadConfig } from './config.ts';
import { ensureHome, errorCode } from './files.ts';
import { downloadFile, type HubLogin, hubLogin } from './hub-http.ts';
import { messageOf, textField } from './json.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

const inboxRoot = (home: string): string => join(home, 'inbox');

/** プロジェクトの受け取ったファイルの置き場。エージェントは読めるが書けない */
export const inboxDir = (home: string, project: string): string => join(inboxRoot(home), project);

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
  login: HubLogin,
  home: string,
  project: string,
  message: Message,
): Promise<Received[]> {
  const dir = join(inboxDir(home, project), message.id);
  const received: Received[] = [];
  for (const ref of message.files) {
    try {
      if (ref.size > LIMITS.file) throw new Error('大きすぎます');
      const bytes = await downloadFile(login, ref.id);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      received.push({ ref, path: saveAs(dir, ref.name, bytes), why: '' });
    } catch (e) {
      received.push({ ref, path: null, why: messageOf(e) });
    }
  }
  return received;
}

/** 添付を ~/.sympathy/inbox/<ID>/ に保存して、場所を返す。名前は送り主が決めた文字なので、フォルダから出さない */
export async function saveAttachments(id: string, files: readonly unknown[]): Promise<string[]> {
  if (files.length === 0) return [];
  const home = ensureHome();
  const login = hubLogin(loadConfig(home));
  const dir = join(inboxRoot(home), basename(id));
  const saved: string[] = [];
  for (const [i, file] of files.entries()) {
    const safe = basename(textField(file, 'name')).replace(/[\p{Cc}\p{Cf}]/gu, '');
    const path = join(dir, `${String(i + 1)}-${safe || 'file'}`);
    try {
      const bytes = await downloadFile(login, textField(file, 'id'));
      // 書く直前に作る：取り寄せている間に、掃除が空のフォルダを消してもよい
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(path, bytes);
      saved.push(path);
    } catch (e) {
      saved.push(`${safe}：取得できません（${messageOf(e)}）`);
    }
  }
  return saved;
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

/**
 * 保管の日数を過ぎた受け取りを消し、空になった ID ごとのフォルダも消す。`projects`（登録したプロジェクト）の
 * 置き場は、空でも残す：エージェントの OS の制限が、その場所を指している
 */
export function pruneInbox(home: string, now: number, projects: readonly string[]): void {
  const inbox = inboxRoot(home);
  const expired = (path: string): boolean => now - statSync(path).mtimeMs > LIMITS.fileDays * DAY_MS;
  for (const name of entries(inbox)) {
    const folder = join(inbox, name);
    // 中身を消すとフォルダの更新時刻が変わるので、先に見る
    const removable = !projects.includes(name) && statSync(folder).isDirectory() && expired(folder);
    for (const entry of entries(folder)) {
      const path = join(folder, entry);
      if (expired(path)) rmSync(path, { recursive: true, force: true });
    }
    if (removable && entries(folder).length === 0) rmdirSync(folder);
  }
}
