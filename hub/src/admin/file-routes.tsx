// ファイルと共有ファイル（F31）の画面と操作
import { type Context, Hono } from 'hono';
import { isFileName } from '../../../shared/protocol.ts';
import { hubOf } from '../env.ts';
import { receiveFile, serveFile } from '../file-http.ts';
import { scopeOf } from '../http-common.ts';
import type { Scope } from '../hub-types.ts';
import { OWNER_ADDRESS } from '../store-types.ts';
import { type AdminEnv, notFound, redirectOr404, shellOf } from './common.tsx';
import { FilesPage } from './file-views.tsx';
import { scopeQuery } from '../paths.ts';

export const fileRoutes = new Hono<AdminEnv>();

/** ファイルの一覧。ワークスペースで絞り込むと、共有ファイル（F31）も出す */
async function filesPage(
  c: Context<AdminEnv>,
  scope: Scope | null,
  error: string | null = null,
  status: 200 | 400 | 409 = 200,
) {
  const hub = hubOf(c.env);
  const person = c.get('person');
  const data = await hub.fileList(person, scope);
  if (data === null) return notFound(c);
  let shared = null;
  if (scope !== null) {
    const files = await hub.sharedList(person, scope.workspace);
    if (files === null) return notFound(c);
    const name = c.req.query('history');
    let history = null;
    if (name !== undefined) {
      const versions = await hub.sharedVersions(person, scope.workspace, name);
      if (versions === null) return notFound(c);
      history = { name, versions };
    }
    shared = { files, history, error };
    c.set('page', 'files');
  }
  return c.html(<FilesPage shell={await shellOf(c)} data={data} scope={scope} shared={shared} />, status);
}

fileRoutes.get('/files', (c) => filesPage(c, scopeOf(c)));

// 共有ファイルの保存。中身は、先に `/files` に上げてある
fileRoutes.post('/shared', async (c) => {
  const scope = scopeOf(c);
  const { name, file, base } = await c.req.parseBody();
  const from = base === '' ? null : Number(base);
  if (
    scope === null ||
    !isFileName(name) ||
    typeof file !== 'string' ||
    (from !== null && !(Number.isSafeInteger(from) && from > 0))
  ) {
    return c.text('指定が正しくありません', 400);
  }
  const result = await hubOf(c.env).saveSharedByPerson(c.get('person'), scope.workspace, name, file, from);
  if (result === null) return notFound(c);
  if ('error' in result) return filesPage(c, scope, `${name}：${result.error}`, result.conflict ? 409 : 400);
  return c.redirect(`/admin/files${scopeQuery(scope)}`, 303);
});

fileRoutes.post('/shared/delete', async (c) => {
  const scope = scopeOf(c);
  const { name } = await c.req.parseBody();
  if (scope === null || typeof name !== 'string') return notFound(c);
  const done = await hubOf(c.env).deleteShared(c.get('person'), scope.workspace, name);
  return redirectOr404(c, done, `/admin/files${scopeQuery(scope)}`);
});

// 本文がファイルそのもの（multipart にすると、Worker が全部を溜める）。ログインと Origin の確認は手前で済んでいる
fileRoutes.post('/files', (c) => receiveFile(c.env, c.req.raw, OWNER_ADDRESS, c.get('person')));

fileRoutes.get('/files/:id', async (c) => {
  if (!(await hubOf(c.env).mayDownload(c.get('person'), c.req.param('id')))) return notFound(c);
  c.set('page', 'file');
  return serveFile(c.env, c.req.raw, c.req.param('id'));
});

fileRoutes.post('/files/:id/delete', async (c) => {
  const done = await hubOf(c.env).deleteFile(c.req.param('id'));
  // 絞り込んでいた一覧に戻る
  return redirectOr404(c, done, `/admin/files${new URL(c.req.url).search}`);
});
