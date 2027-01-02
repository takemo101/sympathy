// アーティファクトのアプリの枠の文書と、画面の橋渡しが使う口（F21・F22・F25）。画面の値と操作は admin/api/artifacts.ts。
// 見えるか・変えられるかは、ハブが「誰として」で確かめる
import { type Context, Hono } from 'hono';
import { stateJson } from '../artifacts.ts';
import { hubOf } from '../env.ts';
import { jsonBody } from '../http-common.ts';
import { artifactFileRoutes } from './artifact-file-routes.ts';
import { type AdminEnv, ARTIFACT_MISSING, appBody, framed, notFound } from './common.tsx';
import { ARTIFACT_CSP, ARTIFACT_HEAD, NETWORK_CSP } from './frame.ts';

export const artifactBridge = new Hono<AdminEnv>({ strict: false });
artifactBridge.route('/', artifactFileRoutes);

/** 版の指定。なければ最新 */
export const versionOf = (value: string | undefined): number | null =>
  value !== undefined && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : null;

artifactBridge.get('/:id/frame', async (c) => {
  const frame = await hubOf(c.env).artifactFrame(c.get('person'), c.req.param('id'), versionOf(c.req.query('v')));
  if (frame === null) return notFound(c);
  return framed(c, frame.network ? NETWORK_CSP : ARTIFACT_CSP, `${ARTIFACT_HEAD}${frame.html}`);
});

artifactBridge.get('/:id/state', async (c) => {
  const since = c.req.query('since');
  const state = await hubOf(c.env).artifactState(
    c.get('person'),
    c.req.param('id'),
    since === undefined ? null : Number(since),
  );
  if (state === null) return notFound(c);
  if (state.entries === null) return c.json({ revision: state.revision });
  return c.body(stateJson(state.revision, state.entries), 200, { 'Content-Type': 'application/json' });
});

/** ハブの操作の結果を返す。null は対象がない、`error` は断られた理由 */
const reply = (c: Context<AdminEnv>, result: object | null) => {
  if (result === null) return c.json(ARTIFACT_MISSING, 404);
  return 'error' in result ? c.json({ message: result.error as string }, 400) : c.json(result);
};

artifactBridge.post('/:id/state', appBody, async (c) => {
  const { key, value } = (await jsonBody(c)) ?? {};
  if (typeof key !== 'string' || (value !== null && typeof value !== 'string')) {
    return c.json({ message: '状態の形が正しくありません' }, 400);
  }
  return reply(c, await hubOf(c.env).setArtifactState(c.get('person'), c.req.param('id'), key, value));
});

// 表の操作。形はハブが確かめる
artifactBridge.post('/:id/db', appBody, async (c) => {
  const result = await hubOf(c.env).artifactDb(c.get('person'), c.req.param('id'), await c.req.text());
  if (result === null) return c.json(ARTIFACT_MISSING, 404);
  if ('error' in result) return c.json({ message: result.error }, 400);
  return c.body(result.value, 200, { 'Content-Type': 'application/json' });
});

// 許可する前に中身を読むための、素の文字。管理者だけ（auth.tsx の一覧にない）
artifactBridge.get('/:id/source', async (c) => {
  const html = await hubOf(c.env).artifactHtml(c.get('person'), c.req.param('id'), versionOf(c.req.query('v')));
  return html === null ? notFound(c) : c.text(html);
});

artifactBridge.post('/:id/errors', appBody, async (c) => {
  const { version, text } = (await jsonBody(c)) ?? {};
  const found = await hubOf(c.env).reportArtifactError(c.get('person'), c.req.param('id'), version, text);
  return found ? c.json({}) : c.json(ARTIFACT_MISSING, 404);
});

artifactBridge.post('/:id/presence', appBody, async (c) => {
  const { client, value } = (await jsonBody(c)) ?? {};
  return reply(c, await hubOf(c.env).artifactPresence(c.get('person'), c.req.param('id'), client, value));
});

artifactBridge.post('/:id/send', appBody, async (c) => {
  const { version, session, to, body } = (await jsonBody(c)) ?? {};
  const request = { version, session, to, body };
  return reply(c, await hubOf(c.env).sendFromArtifact(c.get('person'), c.req.param('id'), request));
});
