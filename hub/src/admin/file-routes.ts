// ファイルそのものの経路：画面からの送信、保存、HTML の隔離した枠と PDF の表示（F35）。画面の値と操作は api/files.ts
import { type Context, Hono } from 'hono';
import { hubOf } from '../env.ts';
import { receiveFile, serveFile } from '../file-http.ts';
import type { StoredFile } from '../files.ts';
import { pdfPath, viewPath } from '../paths.ts';
import { OWNER_ADDRESS } from '../store-types.ts';
import { VIEW_LIMIT, viewKind } from '../view-kind.ts';
import { type AdminEnv, framed, notFound, openedDirectly } from './common.tsx';
import { FRAME_CSP } from './frame.ts';

export const fileRoutes = new Hono<AdminEnv>();

/** 見てよいファイル。権限がないものは、存在しないものと区別させない */
async function allowed(c: Context<AdminEnv>): Promise<StoredFile | null> {
  const hub = hubOf(c.env);
  const id = c.req.param('id') ?? '';
  return (await hub.mayDownload(c.get('person'), id)) ? hub.file(id) : null;
}

// 本文がファイルそのもの（multipart にすると、Worker が全部を溜める）。ログインと Origin の確認は手前で済んでいる
fileRoutes.post('/files', (c) => receiveFile(c.env, c.req.raw, OWNER_ADDRESS, c.get('person')));

fileRoutes.get('/files/:id', async (c) => {
  if (!(await hubOf(c.env).mayDownload(c.get('person'), c.req.param('id')))) return notFound(c);
  c.set('page', 'file');
  return serveFile(c.env, c.req.raw, c.req.param('id'));
});

// PDF の画面はブラウザの表示そのもの。間にページを挟まない。ほかは、画面のアプリに任せる
fileRoutes.get('/files/:id/view', async (c, next) => {
  const file = await allowed(c);
  if (file !== null && viewKind(file.name)?.kind === 'pdf') return c.redirect(pdfPath(file.id), 303);
  return next();
});

fileRoutes.get('/files/:id/frame', async (c) => {
  const file = await allowed(c);
  if (file === null || viewKind(file.name)?.kind !== 'html' || file.size > VIEW_LIMIT) return notFound(c);
  // 直に開くと、画面の `frame-src` が効かず、HTML が自分でよそへ移れる。枠の中でだけ動かす
  if (openedDirectly(c)) return c.redirect(viewPath(file.id), 303);
  const object = await c.env.FILES.get(file.id);
  // UTF-8 として読めない箇所は置き換える
  return object === null ? notFound(c) : framed(c, FRAME_CSP, await object.text());
});

fileRoutes.get('/files/:id/pdf', async (c) => {
  const file = await allowed(c);
  if (file === null || viewKind(file.name)?.kind !== 'pdf') return notFound(c);
  c.set('page', 'file');
  return serveFile(c.env, c.req.raw, file.id, true);
});
