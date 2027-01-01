// 端末から共有アーティファクトを扱う口（F21。docs/protocol.md「共有アーティファクト（HTTP）」）。
// エージェントは常駐が `session` と `project` を付けて呼び、CLI は `workspace` を指定する
import { type Context, Hono } from 'hono';
import { type Env, hubOf } from './env.ts';
import type { Person } from './people.ts';

type Device = {
  Bindings: Env;
  Variables: { body: Record<string, unknown>; scope: { person: Person; workspace: string; by: string } };
};

export const artifacts = new Hono<Device>();

const fail = (c: Context, status: 400 | 401 | 404, error: string, message: string) =>
  c.json({ error, message }, status);
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const NOT_FOUND = 'アーティファクトかワークスペースがないか、この端末では使えません';

// すべての経路で、使えるワークスペースをここで決める
artifacts.use('*', async (c, next) => {
  const key = /^Bearer (.+)$/.exec(c.req.header('Authorization') ?? '')?.[1];
  const hub = hubOf(c.env);
  const machine = key === undefined ? null : await hub.machineOfKey(key);
  if (machine === null) return fail(c, 401, 'unauthorized', '端末のキーが無効です');
  let given: Record<string, unknown> = c.req.query();
  if (c.req.method === 'POST') {
    const body: unknown = await c.req.json().catch(() => null);
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return fail(c, 400, 'bad_frame', '本文が JSON ではありません');
    }
    given = body as Record<string, unknown>;
    c.set('body', given);
  }
  const id = /^\/v1\/artifacts\/([^/]+)/.exec(c.req.path)?.[1] ?? text(given.id);
  const scope = await hub.artifactScope(machine, {
    session: text(given.session),
    project: text(given.project),
    workspace: text(given.workspace),
    id,
  });
  if (scope === null) return fail(c, 404, 'not_found', NOT_FOUND);
  c.set('scope', scope);
  await next();
});

artifacts.get('/', async (c) => {
  const { person, workspace } = c.get('scope');
  return c.json({ artifacts: await hubOf(c.env).artifactList(person, workspace) });
});

artifacts.post('/', async (c) => {
  const { id, name, html, base } = c.get('body');
  const result = await hubOf(c.env).publishArtifact({
    ...c.get('scope'),
    id: text(id),
    name: typeof name === 'string' ? name.trim().slice(0, 80) : '',
    html: typeof html === 'string' ? html : '',
    base: typeof base === 'number' ? base : null,
    session: text(c.get('body').session),
  });
  if (result === null) return fail(c, 404, 'not_found', NOT_FOUND);
  return 'error' in result ? fail(c, 400, 'bad_frame', result.error) : c.json(result, 201);
});

artifacts.get('/:id', async (c) => {
  const source = await hubOf(c.env).artifactSource(c.get('scope').person, c.req.param('id'));
  return source === null ? fail(c, 404, 'not_found', NOT_FOUND) : c.json(source);
});

artifacts.get('/:id/errors', async (c) => {
  const found = await hubOf(c.env).artifactErrors(c.get('scope').person, c.req.param('id'));
  return found === null ? fail(c, 404, 'not_found', NOT_FOUND) : c.json(found);
});

// 表の操作。`request` は JSON の文字列
artifacts.post('/:id/db', async (c) => {
  const { request } = c.get('body');
  if (typeof request !== 'string') return fail(c, 400, 'bad_frame', 'request は JSON の文字列にしてください');
  const result = await hubOf(c.env).artifactDb(c.get('scope').person, c.req.param('id'), request);
  if (result === null) return fail(c, 404, 'not_found', NOT_FOUND);
  return 'error' in result ? fail(c, 400, 'bad_frame', result.error) : c.json({ result: result.value });
});

artifacts.get('/:id/state', async (c) => {
  const state = await hubOf(c.env).artifactState(c.get('scope').person, c.req.param('id'), null);
  if (state?.entries == null) return fail(c, 404, 'not_found', NOT_FOUND);
  // 値は保管した JSON の文字列なので、そのまま組み立てる
  const fields = state.entries.map(([key, value]) => `${JSON.stringify(key)}:${value}`).join(',');
  return c.body(`{"revision":${state.revision},"state":{${fields}}}`, 200, { 'Content-Type': 'application/json' });
});

artifacts.post('/:id/state', async (c) => {
  const { key, value } = c.get('body');
  if (typeof key !== 'string' || (value !== null && typeof value !== 'string')) {
    return fail(c, 400, 'bad_frame', 'key は文字列、value は JSON の文字列か null にしてください');
  }
  const result = await hubOf(c.env).setArtifactState(c.get('scope').person, c.req.param('id'), key, value);
  if (result === null) return fail(c, 404, 'not_found', NOT_FOUND);
  return 'error' in result ? fail(c, 400, 'bad_frame', result.error) : c.json(result);
});
