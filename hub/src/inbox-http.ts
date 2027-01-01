// 端末から受信箱を扱う口（F26。docs/protocol.md「受信箱（HTTP）」）。その端末あてのものだけ
import { Hono } from 'hono';
import { isName } from '../../shared/protocol.ts';
import { type Env, hubOf } from './env.ts';
import { fail, invalid, jsonBody, machineOf, unauthorized } from './http-common.ts';

type Device = { Bindings: Env; Variables: { machine: string } };

export const inbox = new Hono<Device>();

const GONE = '受信箱にありません（終わったか、取り消されたか、この端末あてではありません）';

const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.every((id) => typeof id === 'string');

inbox.use('*', async (c, next) => {
  const machine = await machineOf(c.env, c.req.raw);
  if (machine === null) return unauthorized();
  c.set('machine', machine);
  await next();
});

inbox.get('/', async (c) => {
  const project = c.req.query('project') ?? null;
  if (project !== null && !isName(project)) return invalid(c, 'project は登録名にしてください');
  return c.json({ items: await hubOf(c.env).inboxOf(c.get('machine'), project) });
});

inbox.post('/:id/take', async (c) => {
  const item = await hubOf(c.env).inboxTake(c.get('machine'), c.req.param('id'));
  return item === null ? fail(c, 404, 'not_found', GONE) : c.json({ item });
});

inbox.post('/:id/done', async (c) => {
  const { ok, body, files = [] } = (await jsonBody(c)) ?? {};
  if (typeof ok !== 'boolean' || typeof body !== 'string' || !isIds(files)) {
    return invalid(c, 'ok（真偽）・body（文字）・files（ファイル ID の並び）が要ります');
  }
  const done = await hubOf(c.env).inboxDone(c.get('machine'), c.req.param('id'), { ok, body, files });
  if (done === null) return fail(c, 404, 'not_found', GONE);
  return done.error === null ? c.json({}) : invalid(c, done.error);
});
