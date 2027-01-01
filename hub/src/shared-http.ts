// 端末から共有ファイルを扱う口（F31。docs/protocol.md「共有ファイル（HTTP）」）。
// 使えるワークスペースの決め方はアーティファクトと同じ。本体は、ファイルの HTTP で受け渡す
import { type Context, Hono } from 'hono';
import { isFileName } from '../../shared/protocol.ts';
import { type Env, hubOf } from './env.ts';
import { fail, invalid, jsonBody, machineOf, nonEmpty, unauthorized } from './http-common.ts';

type Device = { Bindings: Env; Variables: { machine: string } };

export const shared = new Hono<Device>();

const NOT_FOUND = 'ワークスペースがないか、この端末では使えません';
const notFound = (c: Context) => fail(c, 404, 'not_found', NOT_FOUND);

/** 要求が指すワークスペース（エージェントは `session` と `project`、CLI は `workspace`） */
const askOf = (given: Record<string, unknown>) => ({
  session: nonEmpty(given.session),
  project: nonEmpty(given.project),
  workspace: nonEmpty(given.workspace),
});

shared.use('*', async (c, next) => {
  const machine = await machineOf(c.env, c.req.raw);
  if (machine === null) return unauthorized();
  c.set('machine', machine);
  await next();
});

/** 使えるワークスペースの一覧。なければ null */
async function filesOf(c: Context<Device>) {
  const hub = hubOf(c.env);
  const scope = await hub.deviceScope(c.get('machine'), askOf(c.req.query()));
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
  if (body === null) return invalid(c, '本文が JSON ではありません');
  const { name, file, base } = body;
  if (!isFileName(name)) return invalid(c, '使えないファイル名です（区切り・制御文字・先頭の . を含められません）');
  if (typeof file !== 'string') return invalid(c, 'file は、上げたファイルの ID にしてください');
  if (base !== null && !(typeof base === 'number' && Number.isInteger(base) && base > 0)) {
    return invalid(c, 'base は、元の版の番号か、新しく作るときは null にしてください');
  }
  const result = await hubOf(c.env).saveSharedByMachine(c.get('machine'), askOf(body), name, file, base);
  if (result === null) return notFound(c);
  if (!('error' in result)) return c.json(result, 201);
  return result.conflict ? c.json({ error: 'conflict', message: result.error }, 409) : invalid(c, result.error);
});
