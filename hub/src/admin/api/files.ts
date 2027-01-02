// ファイルと共有ファイル（F31）の値と操作、ファイルを見る画面（F35）の値
import { type Context, Hono } from 'hono';
import { isFileName } from '../../../../shared/protocol.ts';
import type { FileContent, FilesData, FileViewData, SharedListing } from '../../api/files.ts';
import { parseTable } from '../../csv.ts';
import { hubOf } from '../../env.ts';
import { expiresAt, type StoredFile } from '../../files.ts';
import { scopeOf } from '../../http-common.ts';
import { formatAddress } from '../../store-types.ts';
import { readsContent, VIEW_LIMIT, viewKind } from '../../view-kind.ts';
import type { AdminEnv } from '../common.tsx';
import { done, doneOr404, missing, refused } from './respond.ts';

export const files = new Hono<AdminEnv>();

/** ワークスペースで絞り込むと、共有ファイルも返す */
files.get('/files', async (c) => {
  const hub = hubOf(c.env);
  const person = c.get('person');
  const scope = scopeOf(c);
  const data = await hub.fileList(person, scope);
  if (data === null) return missing(c);
  let shared: SharedListing | null = null;
  if (scope !== null) {
    const list = await hub.sharedList(person, scope.workspace);
    if (list === null) return missing(c);
    const name = c.req.query('history');
    let history: SharedListing['history'] = null;
    if (name !== undefined) {
      const versions = await hub.sharedVersions(person, scope.workspace, name);
      if (versions === null) return missing(c);
      history = { name, versions };
    }
    shared = { files: list, history };
  }
  return c.json({
    used: data.used,
    files: data.files.map((file) => ({
      id: file.id,
      name: file.name,
      size: file.size,
      from: formatAddress(file.uploader),
      expiresAt: expiresAt(file),
    })),
    shared,
  } satisfies FilesData);
});

// 共有ファイルの保存。中身は、先に `/admin/files` に上げてある
files.post('/shared', async (c) => {
  const scope = scopeOf(c);
  const { name, file, base } = await c.req.parseBody();
  const from = base === '' ? null : Number(base);
  if (
    scope === null ||
    !isFileName(name) ||
    typeof file !== 'string' ||
    (from !== null && !(Number.isSafeInteger(from) && from > 0))
  ) {
    return refused(c, '指定が正しくありません');
  }
  const result = await hubOf(c.env).saveSharedByPerson(c.get('person'), scope.workspace, name, file, from);
  if (result === null) return missing(c);
  if ('error' in result) return refused(c, `${name}：${result.error}`, result.conflict ? 409 : 400);
  return done(c);
});

files.post('/shared/delete', async (c) => {
  const scope = scopeOf(c);
  const { name } = await c.req.parseBody();
  if (scope === null || typeof name !== 'string') return missing(c);
  return doneOr404(c, await hubOf(c.env).deleteShared(c.get('person'), scope.workspace, name));
});

files.post('/files/:id/delete', async (c) => doneOr404(c, await hubOf(c.env).deleteFile(c.req.param('id'))));

async function readText(c: Context<AdminEnv>, id: string): Promise<{ text: string; lossy: boolean } | null> {
  const object = await c.env.FILES.get(id);
  if (object === null) return null;
  const bytes = await object.arrayBuffer();
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), lossy: false };
  } catch {
    // 読めない箇所だけを置き換えて、残りは見せる（画面で知らせる）
    return { text: new TextDecoder().decode(bytes), lossy: true };
  }
}

/** 中身が読めなくなっていれば null */
async function contentOf(c: Context<AdminEnv>, file: StoredFile): Promise<FileContent | null> {
  const view = viewKind(file.name);
  if (view === null) return { kind: 'unsupported' };
  // SVG は `<img>` でだけ出す（中のスクリプトは動かず、外も読まない）
  if (view.kind === 'svg') return { kind: 'image' };
  if (!readsContent(view)) return { kind: view.kind as 'image' | 'video' | 'audio' | 'pdf' };
  if (file.size > VIEW_LIMIT) return { kind: 'too-large' };
  const read = await readText(c, file.id);
  if (read === null) return null;
  switch (view.kind) {
    case 'markdown':
      return { kind: 'markdown', ...read };
    case 'text':
      return { kind: 'text', language: view.language, ...read };
    case 'table':
      return { kind: 'table', ...parseTable(read.text, view.delimiter), lossy: read.lossy };
    default:
      return { kind: 'html', lossy: read.lossy };
  }
}

// 権限は、保存（`mayDownload`）と同じ。権限がないものは、存在しないものと区別させない
files.get('/files/:id/view', async (c) => {
  const hub = hubOf(c.env);
  const id = c.req.param('id');
  const file = (await hub.mayDownload(c.get('person'), id)) ? await hub.file(id) : null;
  if (file === null) return missing(c);
  const content = await contentOf(c, file);
  if (content === null) return missing(c);
  return c.json({ id: file.id, name: file.name, size: file.size, content } satisfies FileViewData);
});
