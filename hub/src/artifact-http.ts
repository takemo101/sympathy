// 端末から共有アーティファクトを扱う口（F21。docs/protocol.md「共有アーティファクト（HTTP）」）。
// エージェントは常駐が `session` と `project` を付けて呼び、CLI は `workspace` を指定する
import { Hono } from 'hono';
import { artifactName, stateJson } from './artifacts.ts';
import { type Env, hubOf } from './env.ts';
import { fail, invalid, jsonBody, machineOf, nonEmpty, unauthorized } from './http-common.ts';
import type { DeviceScope } from './hub-types.ts';

type Device = { Bindings: Env; Variables: { body: Record<string, unknown>; scope: DeviceScope } };

export const artifacts = new Hono<Device>();

const NOT_FOUND = 'アーティファクトかワークスペースがないか、この端末では使えません';

// すべての経路で、使えるワークスペースをここで決める
artifacts.use('*', async (c, next) => {
  const machine = await machineOf(c.env, c.req.raw);
  if (machine === null) return unauthorized();
  let given: Record<string, unknown> = c.req.query();
  if (c.req.method === 'POST') {
    const body = await jsonBody(c);
    if (body === null) return invalid(c, '本文が JSON ではありません');
    given = body;
    c.set('body', given);
  }
  const id = /^\/v1\/artifacts\/([^/]+)/.exec(c.req.path)?.[1] ?? nonEmpty(given.id);
  const scope = await hubOf(c.env).artifactScope(machine, {
    session: nonEmpty(given.session),
    project: nonEmpty(given.project),
    workspace: nonEmpty(given.workspace),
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
  const { id, name, html, base = null } = c.get('body');
  // 読めない指定を「指定なし」にすると、版の確かめを飛ばして上書きする
  if (base !== null && !(typeof base === 'number' && Number.isInteger(base) && base > 0)) {
    return invalid(c, 'base は、元の版の番号か、新しく作るときは null にしてください');
  }
  const result = await hubOf(c.env).publishArtifact({
    ...c.get('scope'),
    id: nonEmpty(id),
    name: typeof name === 'string' ? artifactName(name) : '',
    html: typeof html === 'string' ? html : '',
    base,
    session: nonEmpty(c.get('body').session),
  });
  if (result === null) return fail(c, 404, 'not_found', NOT_FOUND);
  return 'error' in result ? invalid(c, result.error) : c.json(result, 201);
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
  if (typeof request !== 'string') return invalid(c, 'request は JSON の文字列にしてください');
  const result = await hubOf(c.env).artifactDb(c.get('scope').person, c.req.param('id'), request);
  if (result === null) return fail(c, 404, 'not_found', NOT_FOUND);
  return 'error' in result ? invalid(c, result.error) : c.json({ result: result.value });
});

artifacts.get('/:id/state', async (c) => {
  const state = await hubOf(c.env).artifactState(c.get('scope').person, c.req.param('id'), null);
  if (state?.entries == null) return fail(c, 404, 'not_found', NOT_FOUND);
  return c.body(stateJson(state.revision, state.entries), 200, { 'Content-Type': 'application/json' });
});

artifacts.post('/:id/state', async (c) => {
  const { key, value } = c.get('body');
  if (typeof key !== 'string' || (value !== null && typeof value !== 'string')) {
    return invalid(c, 'key は文字列、value は JSON の文字列か null にしてください');
  }
  const result = await hubOf(c.env).setArtifactState(c.get('scope').person, c.req.param('id'), key, value);
  if (result === null) return fail(c, 404, 'not_found', NOT_FOUND);
  return 'error' in result ? invalid(c, result.error) : c.json(result);
});
