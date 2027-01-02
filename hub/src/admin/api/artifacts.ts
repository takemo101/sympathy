// 共有アーティファクトの画面の値と操作（F21・F22）。見えるか・変えられるかは、ハブが「誰として」で確かめる。
// アプリの枠と橋渡しの口は、admin/artifact-bridge-routes.ts
import { Hono } from 'hono';
import { ARTIFACT_TOO_LARGE } from '../../../../shared/limit-text.ts';
import { LIMITS } from '../../../../shared/protocol.ts';
import type { ArtifactList, ArtifactSource, ArtifactView } from '../../api/artifacts.ts';
import { artifactName } from '../../artifacts.ts';
import { hubOf } from '../../env.ts';
import { artifactPath, artifactsPath } from '../../paths.ts';
import { versionOf } from '../artifact-bridge-routes.ts';
import type { AdminEnv } from '../common.tsx';
import { field } from '../form.ts';
import { done, doneOr404, missing, refused } from './respond.ts';

export const artifacts = new Hono<AdminEnv>();

/** 本文の何番目の HTML か。番号でなければ、どれにも当たらない -1 */
const blockOf = (value: string): number => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : -1;
};

artifacts.get('/artifacts', async (c) => {
  const workspace = c.req.query('workspace') ?? '';
  const found = await hubOf(c.env).artifactList(c.get('person'), workspace);
  return found === null ? missing(c) : c.json({ workspace, artifacts: found } satisfies ArtifactList);
});

// HTML ファイルから、作るか版を足す。本文を溜めるので、大きさは受け取る前に確かめる
artifacts.post('/artifacts', async (c) => {
  if (Number(c.req.header('Content-Length') ?? 0) > LIMITS.artifact + 10_000) {
    return c.json({ error: ARTIFACT_TOO_LARGE }, 413);
  }
  const body = await c.req.formData();
  const file = body.get('file');
  if (!(file instanceof File)) return refused(c, 'HTML ファイルを選んでください');
  const result = await hubOf(c.env).publishArtifact({
    person: c.get('person'),
    workspace: field(body, 'workspace'),
    id: field(body, 'id') || null,
    name: artifactName(field(body, 'name')),
    html: await file.text(),
    by: null,
  });
  if (result === null) return missing(c);
  if ('error' in result) return refused(c, result.error);
  return done(c, artifactPath(result.id));
});

artifacts.get('/artifacts/new', async (c) => {
  const hub = hubOf(c.env);
  const message = c.req.query('message') ?? '';
  const n = blockOf(c.req.query('n') ?? '0');
  const source = await hub.messageHtml(c.get('person'), message, n);
  if (source === null) return missing(c);
  const found = (await hub.artifactList(c.get('person'), source.workspace)) ?? [];
  const title = /<(title|h1)[^>]*>([^<]{1,80})<\/\1>/i.exec(source.html)?.[2]?.trim() ?? '';
  return c.json({ message, n, title, artifacts: found } satisfies ArtifactSource);
});

artifacts.post('/artifacts/from-message', async (c) => {
  const body = await c.req.parseBody();
  const source = await hubOf(c.env).messageHtml(c.get('person'), field(body, 'message'), blockOf(field(body, 'n')));
  if (source === null) return missing(c);
  const result = await hubOf(c.env).publishArtifact({
    person: c.get('person'),
    workspace: source.workspace,
    id: field(body, 'id') || null,
    name: artifactName(field(body, 'name')),
    html: source.html,
    by: null,
    session: source.session,
  });
  if (result === null) return missing(c);
  if ('error' in result) return refused(c, result.error);
  return done(c, artifactPath(result.id));
});

artifacts.get('/artifacts/:id', async (c) => {
  const page = await hubOf(c.env).artifactPage(c.get('person'), c.req.param('id'));
  if (page === null) return missing(c);
  const version = versionOf(c.req.query('v')) ?? page.artifact.version;
  if (!page.versions.some((v) => v.version === version)) return missing(c);
  return c.json({ ...page, version } satisfies ArtifactView);
});

// 外部との通信の許可（F22）。版を指定する：画面で見た版より後のものを、まとめて許可しない
artifacts.post('/artifacts/:id/network', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.parseBody();
  const version = versionOf(field(body, 'version'));
  if (version === null) return missing(c);
  const next = field(body, 'allow') === 'on' ? version : null;
  const ok = await hubOf(c.env).setArtifactNetwork(c.get('person'), id, next);
  return doneOr404(c, ok, `${artifactPath(id)}?v=${version}`);
});

artifacts.post('/artifacts/:id/delete', async (c) => {
  const workspace = await hubOf(c.env).deleteArtifact(c.get('person'), c.req.param('id'));
  return workspace === null ? missing(c) : done(c, artifactsPath(workspace));
});
