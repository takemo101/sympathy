// 端末の一覧・詳細と管理者の鍵の値と操作
import { Hono } from 'hono';
import { isName, isRotateDays } from '../../../../shared/protocol.ts';
import { accessRequired } from '../../access.ts';
import type { AdminKeyIssued, KeyIssued, MachineData, OverviewData, ProjectData } from '../../api/machines.ts';
import { hubOf } from '../../env.ts';
import { NAME_ERROR, nameOf } from '../../http-common.ts';
import { machinePath } from '../../paths.ts';
import type { AdminEnv } from '../common.tsx';
import { done, doneOr404, missing, refused } from './respond.ts';

export const machines = new Hono<AdminEnv>();

machines.get('/', async (c) => {
  const overview = await hubOf(c.env).overview(c.get('person'));
  return c.json({ overview, access: accessRequired(c.env) } satisfies OverviewData);
});

machines.post('/machines', async (c) => {
  const { name } = await c.req.parseBody();
  if (!isName(name)) return refused(c, '名前は半角の英小文字・数字・_・-（32 文字まで）にしてください。');
  const key = await hubOf(c.env).addMachine(c.get('person'), name);
  if (key === null) return refused(c, `名前 ${name} は使えません。別の名前にしてください。`, 409);
  // キーは URL に残さず、この応答で一度だけ返す
  return c.json({ ok: true, name, key } satisfies KeyIssued);
});

machines.get('/projects/:machine/:project', async (c) => {
  const { machine, project: name } = c.req.param();
  const data = await hubOf(c.env).overview(c.get('person'));
  const project = data.projects.find((p) => p.address === `${machine}/${name}`);
  if (project === undefined) return missing(c);
  const usage = await hubOf(c.env).projectUsage(c.get('person'), { machine, project: name });
  if (usage === null) return missing(c);
  return c.json({ project, usage, now: data.now } satisfies ProjectData);
});

machines.get('/machines/:name', async (c) => {
  const data = await hubOf(c.env).overview(c.get('person'));
  const machine = data.machines.find((m) => m.name === c.req.param('name'));
  if (machine === undefined) return missing(c);
  return c.json({ machine, now: data.now } satisfies MachineData);
});

machines.post('/machines/:name/rekey', async (c) => {
  const name = c.req.param('name');
  const key = await hubOf(c.env).reissueKey(c.get('person'), name);
  return key === null ? missing(c) : c.json({ ok: true, name, key } satisfies KeyIssued);
});

machines.post('/machines/:name/rotation', async (c) => {
  const days = Number((await c.req.parseBody()).days);
  if (!isRotateDays(days)) return refused(c, '間隔が正しくありません');
  const name = c.req.param('name');
  return doneOr404(c, await hubOf(c.env).setRotateDays(c.get('person'), name, days), machinePath(name));
});

machines.post('/machines/:name/manage', async (c) => {
  const manage = (await c.req.parseBody()).manage === 'on';
  const name = c.req.param('name');
  return doneOr404(c, await hubOf(c.env).setManage(c.get('person'), name, manage), machinePath(name));
});

machines.post('/machines/:name/reach', async (c) => {
  const reach = (await c.req.parseBody()).reach === 'on';
  const name = c.req.param('name');
  return doneOr404(c, await hubOf(c.env).setReach(c.get('person'), name, reach), machinePath(name));
});

/** 失効の確認を開けるか */
machines.get('/machines/:name/revoke', async (c) =>
  doneOr404(c, await hubOf(c.env).mayRevoke(c.get('person'), c.req.param('name'))),
);

machines.post('/machines/:name/revoke', async (c) =>
  doneOr404(c, await hubOf(c.env).revokeMachine(c.get('person'), c.req.param('name')), '/admin'),
);

// 管理者の鍵（F24）。管理者だけ（auth.tsx の一覧にない）
machines.post('/admin-keys', async (c) => {
  const name = nameOf((await c.req.parseBody()).name);
  if (name === null) return refused(c, NAME_ERROR);
  return c.json({ ok: true, key: await hubOf(c.env).createAdminKey(name) } satisfies AdminKeyIssued);
});

machines.post('/admin-keys/:id/delete', async (c) => {
  await hubOf(c.env).removeAdminKey(c.req.param('id'));
  return done(c, '/admin');
});
