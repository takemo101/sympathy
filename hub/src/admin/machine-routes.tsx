// 端末の一覧と、そこで開くモーダル（端末・プロジェクト・失効・管理者の鍵）の操作
import { type Context, Hono } from 'hono';
import { isName, isRotateDays } from '../../../shared/protocol.ts';
import { accessRequired } from '../access.ts';
import { hubOf } from '../env.ts';
import { NAME_ERROR, nameOf } from '../http-common.ts';
import type { Overview } from '../hub-types.ts';
import { type AdminEnv, notFound, shellOf } from './common.tsx';
import { AdminKeyPage, KeyPage } from './key-views.tsx';
import { type OverviewDialog, OverviewPage } from './overview-views.tsx';

export const machines = new Hono<AdminEnv>();

/** 端末の一覧を描く。`data` は、開く対象を探すために読んだあとなら渡す */
const overview = async (
  c: Context<AdminEnv>,
  { dialog, status = 200, data }: { dialog?: OverviewDialog; status?: 200 | 400 | 409; data?: Overview } = {},
) =>
  c.html(
    <OverviewPage
      access={accessRequired(c.env)}
      shell={await shellOf(c)}
      data={data ?? (await hubOf(c.env).overview(c.get('person')))}
      dialog={dialog}
    />,
    status,
  );

machines.get('/', (c) => overview(c));

machines.get('/machines', (c) => overview(c, { dialog: { kind: 'add', error: null } }));

machines.post('/machines', async (c) => {
  const { name } = await c.req.parseBody();
  if (!isName(name)) {
    const error = '名前は半角の英小文字・数字・_・-（32 文字まで）にしてください。';
    return overview(c, { dialog: { kind: 'add', error }, status: 400 });
  }
  const key = await hubOf(c.env).addMachine(c.get('person'), name);
  if (key === null) {
    const error = `名前 ${name} は使えません。別の名前にしてください。`;
    return overview(c, { dialog: { kind: 'add', error }, status: 409 });
  }
  // キーを URL に残さないよう、移動せずにこの応答で一度だけ見せる
  return c.html(<KeyPage shell={await shellOf(c)} name={name} machineKey={key} origin={new URL(c.req.url).origin} />);
});

/** プロジェクトの詳細を開いた一覧 */
machines.get('/projects/:machine/:project', async (c) => {
  const { machine, project: name } = c.req.param();
  const data = await hubOf(c.env).overview(c.get('person'));
  const project = data.projects.find((p) => p.address === `${machine}/${name}`);
  if (project === undefined) return notFound(c);
  const usage = await hubOf(c.env).projectUsage(c.get('person'), { machine, project: name });
  if (usage === null) return notFound(c);
  return overview(c, { dialog: { kind: 'project', project, usage }, data });
});

/** 端末 1 台の設定を開いた一覧 */
machines.get('/machines/:name', async (c) => {
  const data = await hubOf(c.env).overview(c.get('person'));
  const machine = data.machines.find((m) => m.name === c.req.param('name'));
  if (machine === undefined) return notFound(c);
  return overview(c, { dialog: { kind: 'machine', machine }, data });
});

machines.post('/machines/:name/rekey', async (c) => {
  const name = c.req.param('name');
  const key = await hubOf(c.env).reissueKey(c.get('person'), name);
  if (key === null) return notFound(c);
  // 追加のときと同じく、この応答で一度だけ見せる
  const origin = new URL(c.req.url).origin;
  return c.html(<KeyPage shell={await shellOf(c)} name={name} machineKey={key} origin={origin} rekeyed />);
});

machines.post('/machines/:name/rotation', async (c) => {
  const days = Number((await c.req.parseBody()).days);
  if (!isRotateDays(days)) return c.text('間隔が正しくありません', 400);
  const name = c.req.param('name');
  if (!(await hubOf(c.env).setRotateDays(c.get('person'), name, days))) return notFound(c);
  return c.redirect(`/admin/machines/${name}`, 303);
});

machines.post('/machines/:name/manage', async (c) => {
  const manage = (await c.req.parseBody()).manage === 'on';
  const name = c.req.param('name');
  if (!(await hubOf(c.env).setManage(c.get('person'), name, manage))) return notFound(c);
  return c.redirect(`/admin/machines/${name}`, 303);
});

machines.post('/machines/:name/reach', async (c) => {
  const reach = (await c.req.parseBody()).reach === 'on';
  const name = c.req.param('name');
  if (!(await hubOf(c.env).setReach(c.get('person'), name, reach))) return notFound(c);
  return c.redirect(`/admin/machines/${name}`, 303);
});

machines.get('/machines/:name/revoke', async (c) => {
  const name = c.req.param('name');
  if (!(await hubOf(c.env).mayRevoke(c.get('person'), name))) return notFound(c);
  return overview(c, { dialog: { kind: 'revoke', name } });
});

machines.post('/machines/:name/revoke', async (c) => {
  if (!(await hubOf(c.env).revokeMachine(c.get('person'), c.req.param('name')))) return notFound(c);
  return c.redirect('/admin', 303);
});

// 管理者の鍵（F24）。管理者だけ（auth.tsx の一覧にない）
machines.get('/admin-keys', (c) => overview(c, { dialog: { kind: 'add-key', error: null } }));

machines.post('/admin-keys', async (c) => {
  const name = nameOf((await c.req.parseBody()).name);
  if (name === null) return overview(c, { dialog: { kind: 'add-key', error: NAME_ERROR }, status: 400 });
  const key = await hubOf(c.env).createAdminKey(name);
  return c.html(<AdminKeyPage shell={await shellOf(c)} adminKey={key} />);
});

machines.get('/admin-keys/:id', async (c) => {
  const keys = (await hubOf(c.env).overview(c.get('person'))).adminKeys ?? [];
  const adminKey = keys.find((k) => k.id === c.req.param('id'));
  return adminKey === undefined ? notFound(c) : overview(c, { dialog: { kind: 'remove-key', adminKey } });
});

machines.post('/admin-keys/:id/delete', async (c) => {
  await hubOf(c.env).removeAdminKey(c.req.param('id'));
  return c.redirect('/admin', 303);
});
