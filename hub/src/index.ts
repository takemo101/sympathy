import { Hono } from 'hono';
import { passesAccess } from './access.ts';
import { admin } from './admin/routes.tsx';
import { adminApi } from './admin-http.ts';
import { artifacts } from './artifact-http.ts';
import { type Env, hubOf } from './env.ts';
import { downloadByMachine, uploadFromMachine } from './file-http.ts';
import { inbox } from './inbox-http.ts';
import { manage } from './manage-http.ts';
import { shared } from './shared-http.ts';

export { Hub } from './hub.ts';

// `/admin/` でも開けるようにする
const app = new Hono<{ Bindings: Env }>({ strict: false });

app.get('/health', (c) => c.json({ ok: true }));

app.use('/v1/*', async (c, next) => {
  if (!(await passesAccess(c.env, c.req.raw))) {
    return c.json({ error: 'unauthorized', message: 'Cloudflare Access のサービストークンが必要です' }, 401);
  }
  await next();
});

app.get('/v1/connect', (c) => {
  if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') return c.text('WebSocket で接続してください', 426);
  return hubOf(c.env).fetch(c.req.raw);
});

app.post('/v1/files', (c) => uploadFromMachine(c.env, c.req.raw));
app.get('/v1/files/:id', (c) => downloadByMachine(c.env, c.req.raw, c.req.param('id')));

app.route('/v1/admin', adminApi);
app.route('/v1/workspaces', manage);
app.route('/v1/artifacts', artifacts);
app.route('/v1/inbox', inbox);
app.route('/v1/shared', shared);
app.route('/admin', admin);

export default app;
