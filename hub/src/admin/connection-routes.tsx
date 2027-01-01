// 外部 API の接続先の管理（F22）。管理者だけ（auth.tsx の一覧にない）
import { type Context, Hono } from 'hono';
import { hubOf } from '../env.ts';
import { type AdminEnv, notFound, shellOf } from './common.tsx';
import { ConnectionsPage } from './connection-views.tsx';

export const connectionPages = new Hono<AdminEnv>({ strict: false });

async function show(c: Context<AdminEnv>, name: string | undefined, error?: string) {
  const { connections, workspaces } = await hubOf(c.env).connectionList();
  const selected = connections.find((x) => x.name === name);
  if (name !== undefined && selected === undefined && error === undefined) return notFound(c);
  return c.html(
    <ConnectionsPage
      shell={await shellOf(c)}
      connections={connections}
      workspaces={workspaces}
      selected={selected}
      error={error}
    />,
    error === undefined ? 200 : 400,
  );
}

connectionPages.get('/', (c) => show(c, c.req.query('name')));

// 追加と保存は同じ（名前が同じなら置き換える。値を空にすると、登録済みの秘密のまま）
connectionPages.post('/', async (c) => {
  const data = await c.req.formData();
  const text = (field: string): string => String(data.get(field) ?? '').trim();
  const name = text('name');
  const error = await hubOf(c.env).saveConnection({
    name,
    base: text('base'),
    methods: data.getAll('method').map(String),
    header: text('header'),
    secret: text('secret'),
    perMinute: Number(text('perMinute')),
    workspaces: data.getAll('workspace').map(String),
  });
  if (error !== null) return show(c, undefined, error);
  return c.redirect('/admin/connections', 303);
});

connectionPages.post('/delete', async (c) => {
  await hubOf(c.env).removeConnection(String((await c.req.parseBody()).name ?? ''));
  return c.redirect('/admin/connections', 303);
});
