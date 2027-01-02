// 招待と人の管理の値と操作（F20）。招待した人も使うハブでだけ開く。管理者だけ（auth.tsx の一覧にない）
import { Hono } from 'hono';
import { multiUser } from '../../access.ts';
import type { InviteCreated } from '../../api/people.ts';
import { hubOf } from '../../env.ts';
import type { AdminEnv } from '../common.tsx';
import { field, fieldList } from '../form.ts';
import { done, doneOr404, missing, refused } from './respond.ts';

export const people = new Hono<AdminEnv>();

people.use('/people/*', async (c, next) => (multiUser(c.env) ? next() : missing(c)));

/** 一覧。`?person=`（設定を開いている人）がいなければ 404 */
people.get('/people', async (c) => {
  const data = await hubOf(c.env).peopleList();
  const email = c.req.query('person');
  if (email !== undefined && !data.people.some((p) => p.email === email)) return missing(c);
  return c.json(data);
});

people.post('/people/invite', async (c) => {
  const workspaces = fieldList(await c.req.formData(), 'workspace');
  if (workspaces.length === 0) return refused(c, 'ワークスペースを 1 つ以上選んでください。');
  const secret = await hubOf(c.env).createInvite(workspaces);
  const link = `${new URL(c.req.url).origin}/admin/invite/${secret}`;
  return c.json({ ok: true, link } satisfies InviteCreated);
});

people.post('/people/approve', async (c) => {
  const approved = await hubOf(c.env).approveInvite(field(await c.req.parseBody(), 'invite'));
  return doneOr404(c, approved, '/admin/people');
});

people.post('/people/reject', async (c) => {
  await hubOf(c.env).removeInvite(field(await c.req.parseBody(), 'invite'));
  return done(c, '/admin/people');
});

people.post('/people/workspaces', async (c) => {
  const data = await c.req.formData();
  const saved = await hubOf(c.env).setPersonWorkspaces(field(data, 'email'), fieldList(data, 'workspace'));
  return doneOr404(c, saved, '/admin/people');
});

people.post('/people/remove', async (c) => {
  const removed = await hubOf(c.env).removePerson(field(await c.req.parseBody(), 'email'));
  return doneOr404(c, removed, '/admin/people');
});
