// ビューアの経路（F35）：画面、HTML の隔離した枠、PDF の表示。権限は、保存（`mayDownload`）と同じ
import { type Context, Hono } from 'hono';
import { hubOf } from '../env.ts';
import { serveFile } from '../file-http.ts';
import type { StoredFile } from '../files.ts';
import { readsContent, VIEW_LIMIT, viewKind } from '../view-kind.ts';
import { type AdminEnv, framed, notFound, shellOf } from './common.tsx';
import { FileEmbed, type FileText, FileViewPage } from './file-viewer.tsx';
import { FRAME_CSP } from './frame.ts';
import { pdfPath } from './paths.ts';

export const fileViewRoutes = new Hono<AdminEnv>();

/** 見てよいファイル。権限がないものは、存在しないものと区別させない */
async function allowed(c: Context<AdminEnv>): Promise<StoredFile | null> {
  const hub = hubOf(c.env);
  const id = c.req.param('id') ?? '';
  return (await hub.mayDownload(c.get('person'), id)) ? hub.file(id) : null;
}

async function readText(c: Context<AdminEnv>, id: string): Promise<FileText | null> {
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

fileViewRoutes.get('/files/:id/view', async (c) => {
  const file = await allowed(c);
  if (file === null) return notFound(c);
  const view = viewKind(file.name);
  const embed = c.req.query('embed') === '1';
  // PDF の画面はブラウザの表示そのもの。間にページを挟まない
  if (view?.kind === 'pdf' && !embed) return c.redirect(pdfPath(file.id), 303);
  let content: FileText | null | 'too-large' = null;
  if (view !== null && readsContent(view)) {
    if (file.size > VIEW_LIMIT) content = 'too-large';
    else {
      content = await readText(c, file.id);
      if (content === null) return notFound(c);
    }
  }
  c.set('page', view?.kind === 'markdown' ? 'markdown' : 'view');
  const shown = { file, view, content };
  // モーダルの中の表示。この画面の中でだけ、枠に入れられる
  if (embed) {
    c.set('embedded', true);
    return c.html(<FileEmbed nonce={c.get('nonce')} {...shown} />);
  }
  return c.html(<FileViewPage shell={await shellOf(c)} {...shown} />);
});

fileViewRoutes.get('/files/:id/frame', async (c) => {
  const file = await allowed(c);
  if (file === null || viewKind(file.name)?.kind !== 'html' || file.size > VIEW_LIMIT) return notFound(c);
  // 直に開くと、画面の `frame-src` が効かず、HTML が自分でよそへ移れる。枠の中でだけ動かす
  const dest = c.req.header('Sec-Fetch-Dest');
  if (dest !== undefined && dest !== 'iframe') return c.redirect(`/admin/files/${file.id}/view`, 303);
  const content = await readText(c, file.id);
  return content === null ? notFound(c) : framed(c, FRAME_CSP, content.text);
});

fileViewRoutes.get('/files/:id/pdf', async (c) => {
  const file = await allowed(c);
  if (file === null || viewKind(file.name)?.kind !== 'pdf') return notFound(c);
  c.set('page', 'file');
  return serveFile(c.env, c.req.raw, file.id, true);
});
