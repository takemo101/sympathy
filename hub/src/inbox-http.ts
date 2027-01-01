// 端末から受信箱を扱う口（F26。docs/protocol.md「受信箱（HTTP）」）。その端末あてのものだけ
import { type Context, Hono } from 'hono';
import { isName } from '../../shared/protocol.ts';
import { type Env, hubOf } from './env.ts';

type Device = { Bindings: Env; Variables: { machine: string } };

export const inbox = new Hono<Device>();

const fail = (c: Context, status: 400 | 401 | 404, error: string, message: string) =>
  c.json({ error, message }, status);
const GONE = '受信箱にありません（終わったか、取り消されたか、この端末あてではありません）';

const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.every((id) => typeof id === 'string');

inbox.use('*', async (c, next) => {
  const key = /^Bearer (.+)$/.exec(c.req.header('Authorization') ?? '')?.[1];
  const machine = key === undefined ? null : await hubOf(c.env).machineOfKey(key);
  if (machine === null) return fail(c, 401, 'unauthorized', '端末のキーが無効です');
  c.set('machine', machine);
  await next();
});

inbox.get('/', async (c) => {
  const project = c.req.query('project') ?? null;
  if (project !== null && !isName(project)) return fail(c, 400, 'bad_frame', 'project は登録名にしてください');
  return c.json({ items: await hubOf(c.env).inboxOf(c.get('machine'), project) });
});

inbox.post('/:id/take', async (c) => {
  const item = await hubOf(c.env).inboxTake(c.get('machine'), c.req.param('id'));
  return item === null ? fail(c, 404, 'not_found', GONE) : c.json({ item });
});

inbox.post('/:id/done', async (c) => {
  const given: unknown = await c.req.json().catch(() => null);
  const {
    ok,
    body,
    files = [],
  } = (typeof given === 'object' && given !== null ? given : {}) as Record<string, unknown>;
  if (typeof ok !== 'boolean' || typeof body !== 'string' || !isIds(files)) {
    return fail(c, 400, 'bad_frame', 'ok（真偽）・body（文字）・files（ファイル ID の並び）が要ります');
  }
  const done = await hubOf(c.env).inboxDone(c.get('machine'), c.req.param('id'), { ok, body, files });
  if (done === null) return fail(c, 404, 'not_found', GONE);
  return done.error === null ? c.json({}) : fail(c, 400, 'bad_frame', done.error);
});
