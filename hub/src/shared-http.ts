// 端末から共有ファイルを扱う口（F31。docs/protocol.md「共有ファイル（HTTP）」）。
// 使えるワークスペースの決め方はアーティファクトと同じ。本体は、ファイルの HTTP で受け渡す
import { type Context, Hono } from 'hono';
import { isFileName } from '../../shared/protocol.ts';
import { hubOf } from './env.ts';
import {
  BASE_ERROR,
  FILE_NAME_ERROR,
  fail,
  invalid,
  isVersion,
  jsonBody,
  type MachineAuth,
  machineAuth,
  notJson,
  scopeRequestOf,
} from './http-common.ts';

export const shared = new Hono<MachineAuth>();

const notFound = (c: Context) => fail(c, 404, 'not_found', 'ワークスペースがないか、この端末では使えません');

shared.use('*', machineAuth);

/** 使えるワークスペースの一覧。なければ null */
async function filesOf(c: Context<MachineAuth>) {
  const hub = hubOf(c.env);
  const scope = await hub.deviceScope(c.get('machine'), scopeRequestOf(c.req.query()));
  return scope === null ? null : hub.sharedList(scope.person, scope.workspace);
}

shared.get('/', async (c) => {
  const files = await filesOf(c);
  return files === null ? notFound(c) : c.json({ files });
});

shared.get('/file', async (c) => {
  const files = await filesOf(c);
  if (files === null) return notFound(c);
  const wanted = c.req.query('name')?.normalize('NFC');
  const found = files.find((f) => f.name === wanted);
  if (found === undefined) return fail(c, 404, 'not_found', 'その名前の共有ファイルはありません');
  const { name, version, fileId: id, size, type } = found;
  return c.json({ name, version, file: { id, name, size, type, version } });
});

shared.post('/', async (c) => {
  const body = await jsonBody(c);
  if (body === null) return notJson(c);
  const { name, file, base } = body;
  if (!isFileName(name)) return invalid(c, FILE_NAME_ERROR);
  if (typeof file !== 'string') return invalid(c, 'file は、上げたファイルの ID にしてください');
  if (base !== null && !isVersion(base)) return invalid(c, BASE_ERROR);
  const result = await hubOf(c.env).saveSharedByMachine(c.get('machine'), scopeRequestOf(body), name, file, base);
  if (result === null) return notFound(c);
  if (!('error' in result)) return c.json(result, 201);
  return result.conflict ? c.json({ error: 'conflict', message: result.error }, 409) : invalid(c, result.error);
});
