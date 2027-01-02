// 共有アーティファクトの画面（F21）。見えるか・変えられるかは、ハブが「誰として」で確かめる
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { LIMITS } from '../../../shared/protocol.ts';
import { artifactName, stateJson } from '../artifacts.ts';
import { hubOf } from '../env.ts';
import { jsonBody } from '../http-common.ts';
import { ADMIN } from '../people.ts';
import { artifactFileRoutes } from './artifact-file-routes.ts';
import { ArtifactEmbed, ArtifactPage, ArtifactsPage, SaveArtifactPage } from './artifact-views.tsx';
import { type AdminEnv, framed, notFound, shellOf } from './common.tsx';
import { field } from './form.ts';
import { ARTIFACT_CSP, ARTIFACT_HEAD, NETWORK_CSP } from './frame.ts';

export const artifactPages = new Hono<AdminEnv>({ strict: false });
artifactPages.route('/', artifactFileRoutes);

/** 版の指定。なければ最新 */
const versionOf = (value: string | undefined): number | null =>
  value !== undefined && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : null;

async function list(c: Context<AdminEnv>, workspace: string, error: string | null, status: 200 | 400 = 200) {
  const artifacts = await hubOf(c.env).artifactList(c.get('person'), workspace);
  if (artifacts === null) return notFound(c);
  const shell = await shellOf(c);
  return c.html(<ArtifactsPage shell={shell} workspace={workspace} artifacts={artifacts} error={error} />, status);
}

artifactPages.get('/', (c) => list(c, c.req.query('workspace') ?? '', null));

// HTML ファイルから、作るか版を足す。本文を溜めるので、大きさは受け取る前に確かめる
artifactPages.post('/', async (c) => {
  const tooLarge = `HTML は ${LIMITS.artifact / 1_000_000}MB までです`;
  if (Number(c.req.header('Content-Length') ?? 0) > LIMITS.artifact + 10_000) return c.text(tooLarge, 413);
  const body = await c.req.formData();
  const workspace = field(body, 'workspace');
  const file = body.get('file');
  if (!(file instanceof File)) return list(c, workspace, 'HTML ファイルを選んでください', 400);
  const result = await hubOf(c.env).publishArtifact({
    person: c.get('person'),
    workspace,
    id: field(body, 'id') || null,
    name: artifactName(field(body, 'name')),
    html: await file.text(),
    by: null,
  });
  if (result === null) return notFound(c);
  if ('error' in result) return list(c, workspace, result.error, 400);
  return c.redirect(`/admin/artifacts/${result.id}`, 303);
});

/** 発言の HTML を保存する画面 */
async function savePage(c: Context<AdminEnv>, message: string, n: number, error: string | null) {
  const hub = hubOf(c.env);
  const source = await hub.messageHtml(c.get('person'), message, n);
  if (source === null) return notFound(c);
  const artifacts = (await hub.artifactList(c.get('person'), source.workspace)) ?? [];
  const title = /<(title|h1)[^>]*>([^<]{1,80})<\/\1>/i.exec(source.html)?.[2]?.trim() ?? '';
  const shell = await shellOf(c);
  return c.html(
    <SaveArtifactPage shell={shell} source={{ message, n, title }} artifacts={artifacts} error={error} />,
    error === null ? 200 : 400,
  );
}

artifactPages.get('/new', (c) => {
  const n = Number(c.req.query('n') ?? '0');
  return savePage(c, c.req.query('message') ?? '', Number.isInteger(n) && n >= 0 ? n : -1, null);
});

artifactPages.post('/from-message', async (c) => {
  const body = await c.req.parseBody();
  const message = field(body, 'message');
  const n = Number(field(body, 'n'));
  const source = await hubOf(c.env).messageHtml(c.get('person'), message, Number.isInteger(n) ? n : -1);
  if (source === null) return notFound(c);
  const result = await hubOf(c.env).publishArtifact({
    person: c.get('person'),
    workspace: source.workspace,
    id: field(body, 'id') || null,
    name: artifactName(field(body, 'name')),
    html: source.html,
    by: null,
    session: source.session,
  });
  if (result === null) return notFound(c);
  if ('error' in result) return savePage(c, message, n, result.error);
  return c.redirect(`/admin/artifacts/${result.id}`, 303);
});

artifactPages.get('/:id', async (c) => {
  const page = await hubOf(c.env).artifactPage(c.get('person'), c.req.param('id'));
  if (page === null) return notFound(c);
  const version = versionOf(c.req.query('v')) ?? page.artifact.version;
  if (!page.versions.some((v) => v.version === version)) return notFound(c);
  c.set('page', 'artifact');
  // 会話の画面のモーダルの中に出す。この画面の中でだけ、枠に入れられる
  if (c.req.query('embed') === '1') {
    // 直に開いたら、いつものページへ。アプリの枠が全面になると、本物の確認を見分けられない
    const dest = c.req.header('Sec-Fetch-Dest');
    if (dest !== undefined && dest !== 'iframe') return c.redirect(`/admin/artifacts/${page.artifact.id}`, 303);
    c.set('embedded', true);
    return c.html(<ArtifactEmbed nonce={c.get('nonce')} admin={c.get('person') === ADMIN} {...page} />);
  }
  return c.html(<ArtifactPage shell={await shellOf(c)} {...page} version={version} />);
});

artifactPages.get('/:id/frame', async (c) => {
  const frame = await hubOf(c.env).artifactFrame(c.get('person'), c.req.param('id'), versionOf(c.req.query('v')));
  if (frame === null) return notFound(c);
  return framed(c, frame.network ? NETWORK_CSP : ARTIFACT_CSP, `${ARTIFACT_HEAD}${frame.html}`);
});

artifactPages.get('/:id/state', async (c) => {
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

// アプリの橋渡しが送る JSON。大きすぎる本文は、読み切る前に断る
const appBody = bodyLimit({
  maxSize: LIMITS.appRequest,
  onError: (c) => c.json({ message: '要求が大きすぎます' }, 413),
});
const MISSING = { message: 'アーティファクトがありません' };

/** ハブの操作の結果を返す。null は対象がない、`error` は断られた理由 */
const reply = (c: Context<AdminEnv>, result: object | null) => {
  if (result === null) return c.json(MISSING, 404);
  return 'error' in result ? c.json({ message: result.error as string }, 400) : c.json(result);
};

artifactPages.post('/:id/state', appBody, async (c) => {
  const { key, value } = (await jsonBody(c)) ?? {};
  if (typeof key !== 'string' || (value !== null && typeof value !== 'string')) {
    return c.json({ message: '状態の形が正しくありません' }, 400);
  }
  return reply(c, await hubOf(c.env).setArtifactState(c.get('person'), c.req.param('id'), key, value));
});

// 表の操作。形はハブが確かめる
artifactPages.post('/:id/db', appBody, async (c) => {
  const result = await hubOf(c.env).artifactDb(c.get('person'), c.req.param('id'), await c.req.text());
  if (result === null) return c.json(MISSING, 404);
  if ('error' in result) return c.json({ message: result.error }, 400);
  return c.body(result.value, 200, { 'Content-Type': 'application/json' });
});

// 許可する前に中身を読むための、素の文字。管理者だけ（auth.tsx の一覧にない）
artifactPages.get('/:id/source', async (c) => {
  const html = await hubOf(c.env).artifactHtml(c.get('person'), c.req.param('id'), versionOf(c.req.query('v')));
  return html === null ? notFound(c) : c.text(html);
});

artifactPages.post('/:id/errors', appBody, async (c) => {
  const { version, text } = (await jsonBody(c)) ?? {};
  const found = await hubOf(c.env).reportArtifactError(c.get('person'), c.req.param('id'), version, text);
  return found ? c.json({}) : c.json(MISSING, 404);
});

artifactPages.post('/:id/presence', appBody, async (c) => {
  const { client, value } = (await jsonBody(c)) ?? {};
  return reply(c, await hubOf(c.env).artifactPresence(c.get('person'), c.req.param('id'), client, value));
});

artifactPages.post('/:id/send', appBody, async (c) => {
  const { version, session, to, body } = (await jsonBody(c)) ?? {};
  const request = { version, session, to, body };
  return reply(c, await hubOf(c.env).sendFromArtifact(c.get('person'), c.req.param('id'), request));
});

// 外部との通信の許可（F22）。版を指定する：画面で見た版より後のものを、まとめて許可しない
artifactPages.post('/:id/network', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.parseBody();
  const version = versionOf(field(body, 'version'));
  if (version === null) return notFound(c);
  const next = field(body, 'allow') === 'on' ? version : null;
  if (!(await hubOf(c.env).setArtifactNetwork(c.get('person'), id, next))) return notFound(c);
  return c.redirect(`/admin/artifacts/${encodeURIComponent(id)}?v=${version}`, 303);
});

artifactPages.post('/:id/delete', async (c) => {
  const workspace = await hubOf(c.env).deleteArtifact(c.get('person'), c.req.param('id'));
  return workspace === null ? notFound(c) : c.redirect(`/admin/artifacts?workspace=${workspace}`, 303);
});
