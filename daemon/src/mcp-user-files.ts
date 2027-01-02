// 手元の MCP が読むファイル：公開する HTML と、共有ファイルの中身。

import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { ARTIFACT_SIZE, ARTIFACT_TOO_LARGE } from '../../shared/limit-text.ts';
import { LIMITS, utf8Length } from '../../shared/protocol.ts';
import { checkAttachment, readAttachment } from './attachments.ts';
import { nameFromFile } from './cli-artifact.ts';
import { projectHere } from './cli-inbox.ts';
import { ensureHome } from './files.ts';
import { textField } from './json.ts';
import { sourceOf } from './shared-files.ts';

/** 公開する HTML。ファイルは .html だけを読む：ほかのファイル（鍵など）を、皆が見る場所へ出さない */
export function htmlOf(args: unknown): { html: string; name: string } {
  const path = textField(args, 'path');
  const inline = textField(args, 'html');
  const name = textField(args, 'name');
  if ((path === '') === (inline === '')) throw new Error('path か html の、どちらか一方を渡してください');
  if (path === '') {
    if (utf8Length(inline) > LIMITS.artifact) throw new Error(ARTIFACT_TOO_LARGE);
    return { html: inline, name };
  }
  // リンクをたどった先の名前で確かめ、開いたものを読む（確かめた後に、別のファイルへのリンクに差し替えさせない）
  const file = realpathSync(resolve(path));
  if (!/\.html?$/i.test(file)) throw new Error('公開できるのは .html か .htm のファイルだけです');
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const found = fstatSync(fd);
    if (!found.isFile() || found.size > LIMITS.artifact) throw new Error(`HTML は ${ARTIFACT_SIZE} までのファイルです`);
    return { html: readFileSync(fd, 'utf8'), name: name || nameFromFile(file) };
  } finally {
    closeSync(fd);
  }
}

/** 保存する中身。ファイルは、添付と同じ規則：いまのフォルダの登録プロジェクトの中だけ */
export async function sharedBytes(args: unknown): Promise<Uint8Array<ArrayBuffer>> {
  const source = sourceOf(args);
  if (source.path === null) {
    if (utf8Length(source.content) > LIMITS.file) throw new Error('中身が大きすぎます');
    return new TextEncoder().encode(source.content);
  }
  const root = projectHere().path;
  return readAttachment(root, ensureHome(), checkAttachment(root, resolve(source.path)).file);
}
