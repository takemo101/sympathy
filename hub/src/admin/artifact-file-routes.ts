// アーティファクトのアプリが、そのワークスペースの共有ファイル（F31）を読み書きする口（画面の橋渡し用）。
// ワークスペースはハブがアーティファクトから決め、枠や画面には選ばせない。できることは、開いている人の権限のまま
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { isFileName, LIMITS } from '../../../shared/protocol.ts';
import { hubOf } from '../env.ts';
import { serveFile } from '../file-http.ts';
import { jsonBody } from '../http-common.ts';
import type { AdminEnv } from './common.tsx';

/** アプリに渡せる大きさ。画面がまるごと持って枠へ送るので、添付の上限より小さくする */
const READ_MAX = 20 * 1024 * 1024;
const MISSING = { message: 'アーティファクトがありません' };

export const artifactFileRoutes = new Hono<AdminEnv>();

/** そのアーティファクトのワークスペースの共有ファイル。見えなければ null */
async function filesOf(c: Context<AdminEnv>, artifact: string) {
  const hub = hubOf(c.env);
  const workspace = await hub.artifactWorkspace(c.get('person'), artifact);
  return workspace === null ? null : hub.sharedList(c.get('person'), workspace);
}

artifactFileRoutes.get('/:id/files', async (c) => {
  const files = await filesOf(c, c.req.param('id'));
  if (files === null) return c.json(MISSING, 404);
  // ファイルの ID や保存した人は、アプリに渡さない
  return c.json({
    files: files.map(({ name, version, size, type, updatedAt }) => ({ name, version, size, type, updatedAt })),
  });
});

// 最新の版の中身。版は、中身と同じ応答で知らせる（一覧の後に版が増えても、食い違わない）
artifactFileRoutes.get('/:id/files/content', async (c) => {
  const files = await filesOf(c, c.req.param('id'));
  if (files === null) return c.json(MISSING, 404);
  const wanted = c.req.query('name')?.normalize('NFC');
  const found = files.find((f) => f.name === wanted);
  if (found === undefined) return c.json({ message: 'その名前の共有ファイルはありません' }, 404);
  if (found.size > READ_MAX) {
    return c.json({ message: `大きすぎて読めません（アプリが読めるのは ${READ_MAX / 1024 / 1024}MB まで）` }, 413);
  }
  const response = await serveFile(c.env, c.req.raw, found.fileId);
  // 配るファイルの守り（何も実行させない CSP）のままにする
  c.set('page', 'file');
  response.headers.set('X-Shared-Version', String(found.version));
  return response;
});

const saveBody = bodyLimit({
  maxSize: LIMITS.appRequest,
  onError: (c) => c.json({ message: '要求が大きすぎます' }, 413),
});

// 中身は、先に画面が `/admin/files` に上げてある
artifactFileRoutes.post('/:id/files', saveBody, async (c) => {
  const { name, file, base } = (await jsonBody(c)) ?? {};
  if (
    !isFileName(name) ||
    typeof file !== 'string' ||
    !(base === null || (typeof base === 'number' && Number.isSafeInteger(base) && base > 0))
  ) {
    return c.json({ message: '指定が正しくありません' }, 400);
  }
  const hub = hubOf(c.env);
  const workspace = await hub.artifactWorkspace(c.get('person'), c.req.param('id'));
  if (workspace === null) return c.json(MISSING, 404);
  const result = await hub.saveSharedByPerson(c.get('person'), workspace, name, file, base);
  if (result === null) return c.json(MISSING, 404);
  if ('error' in result) return c.json({ message: result.error }, result.conflict ? 409 : 400);
  return c.json(result);
});
