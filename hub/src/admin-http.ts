// 管理者の鍵を持つ端末の CLI から、画面と同じ操作をする（F24。docs/protocol.md「管理の操作（HTTP）」）。
// 鍵の発行と取り消しは、ここに置かない（画面だけ）
import { type Context, Hono } from 'hono';
import { isName, isRotateDays, LIMITS } from '../../shared/protocol.ts';
import { multiUser } from './access.ts';
import { ADMIN_KEY_PREFIX } from './admin-keys.ts';
import { hubOf } from './env.ts';
import { bearerKey, fail, invalid, jsonBody } from './http-common.ts';
import { type Manage, textOf, workspaceRoutes } from './manage-http.ts';
import { ADMIN } from './people.ts';

export const adminApi = new Hono<Manage>();

adminApi.use('*', async (c, next) => {
  const key = bearerKey(c.req.header('Authorization'));
  if (key === undefined || !key.startsWith(ADMIN_KEY_PREFIX) || !(await hubOf(c.env).useAdminKey(key))) {
    return fail(c, 401, 'unauthorized', '管理者の鍵が無効です');
  }
  c.set('person', ADMIN);
  c.set('detail', true);
  if (c.req.method !== 'GET') {
    const body = await jsonBody(c);
    if (body === null) return invalid(c, '本文が JSON ではありません');
    c.set('body', body);
  }
  await next();
});

const gone = (c: Context) => fail(c, 404, 'not_found', '対象がありません');
const done = (c: Context, ok: boolean) => (ok ? c.json({}) : gone(c));
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const list = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length <= 100 && v.every((x) => typeof x === 'string') ? (v as string[]) : null;
const scopeOf = (c: Context<Manage>) => {
  const workspace = c.req.query('workspace');
  return workspace === undefined ? null : { workspace, session: c.req.query('session') ?? null };
};

// 端末

adminApi.get('/overview', async (c) => c.json(await hubOf(c.env).overview(ADMIN)));

adminApi.post('/machines', async (c) => {
  const { name } = c.get('body');
  if (!isName(name)) return invalid(c, '名前は、英小文字か数字で始め、英小文字・数字・_・- の 32 文字までです');
  const key = await hubOf(c.env).addMachine(ADMIN, name);
  return key === null ? invalid(c, `名前 ${name} は使えません`) : c.json({ key }, 201);
});

adminApi.post('/machines/:name', async (c) => {
  const { rotateDays, manage, reach } = c.get('body');
  if (rotateDays !== undefined && !(typeof rotateDays === 'number' && isRotateDays(rotateDays))) {
    return invalid(c, '入れ替えの間隔が正しくありません');
  }
  for (const value of [manage, reach]) {
    if (value !== undefined && typeof value !== 'boolean') return invalid(c, 'manage と reach は true か false です');
  }
  const hub = hubOf(c.env);
  const name = c.req.param('name');
  if (rotateDays !== undefined && !(await hub.setRotateDays(ADMIN, name, rotateDays))) return gone(c);
  if (typeof manage === 'boolean' && !(await hub.setManage(ADMIN, name, manage))) return gone(c);
  if (typeof reach === 'boolean' && !(await hub.setReach(ADMIN, name, reach))) return gone(c);
  return c.json({});
});

// 画面と同じく、再発行できるのは管理者自身の端末だけ（他人のキーを受け取ると、なりすませる）
adminApi.post('/machines/:name/rekey', async (c) => {
  const key = await hubOf(c.env).reissueKey(ADMIN, c.req.param('name'));
  return key === null ? gone(c) : c.json({ key });
});

adminApi.post('/machines/:name/revoke', async (c) =>
  done(c, await hubOf(c.env).revokeMachine(ADMIN, c.req.param('name'))),
);

// ワークスペースとセッション（作る・変えるは、端末の操作と同じ経路）

adminApi.post('/workspaces/:workspace/delete', async (c) =>
  done(c, await hubOf(c.env).deleteWorkspace(c.req.param('workspace'))),
);

adminApi.post('/workspaces/:workspace/sessions/:session/delete', async (c) => {
  const { workspace, session } = c.req.param();
  return done(c, await hubOf(c.env).deleteSession(workspace, session));
});

adminApi.post('/workspaces/:workspace/sessions/:session/send', async (c) => {
  const { workspace, session } = c.req.param();
  const to = list(c.get('body').to);
  if (to === null) return invalid(c, 'to は宛先の並びにしてください');
  const result = await hubOf(c.env).sendAsOwner(
    ADMIN,
    workspace,
    session,
    to,
    text(c.get('body').body),
    [],
    c.get('body').later === true,
  );
  if (result === null) return gone(c);
  return result.error === null ? c.json({}) : invalid(c, result.error);
});

adminApi.post('/workspaces/:workspace/sessions/:session/stop', async (c) => {
  const { workspace, session } = c.req.param();
  return done(c, await hubOf(c.env).stop(ADMIN, workspace, session, text(c.get('body').id)));
});

adminApi.post('/workspaces/:workspace/sessions/:session/models', async (c) => {
  const { workspace, session } = c.req.param();
  const { address, model = '', effort = '' } = c.get('body');
  const to = textOf(address, 100);
  const chosen = { model: textOf(model, LIMITS.choice), effort: textOf(effort, LIMITS.choice) };
  if (to === null || chosen.model === null || chosen.effort === null) return invalid(c, '指定が正しくありません');
  const choices = { [to]: { model: chosen.model, effort: chosen.effort } };
  return done(c, await hubOf(c.env).setSessionModels(ADMIN, workspace, session, choices));
});

adminApi.route('/workspaces', workspaceRoutes);

// 会話の履歴とファイル

adminApi.get('/messages', async (c) => {
  const messages = await hubOf(c.env).latestMessages(ADMIN, scopeOf(c));
  return messages === null ? gone(c) : c.json({ messages });
});

adminApi.get('/messages/:id', async (c) => {
  const message = await hubOf(c.env).shownMessage(ADMIN, c.req.param('id'));
  return message === null ? gone(c) : c.json({ message });
});

adminApi.post('/messages/:id/delete', async (c) => done(c, await hubOf(c.env).deleteMessage(c.req.param('id'))));

adminApi.get('/files', async (c) => {
  const files = await hubOf(c.env).fileList(ADMIN, scopeOf(c));
  return files === null ? gone(c) : c.json(files);
});

adminApi.post('/files/:id/delete', async (c) => done(c, await hubOf(c.env).deleteFile(c.req.param('id'))));

// メンバー（招待した人も使うハブだけ）

adminApi.use('/people/*', async (c, next) =>
  multiUser(c.env) ? next() : invalid(c, 'このハブは、招待した人を使う設定ではありません'),
);

adminApi.get('/people', async (c) => c.json(await hubOf(c.env).peopleList()));

// 招待リンクは、返す経路を端末がハブの URL に足して作る
adminApi.post('/people/invite', async (c) => {
  const workspaces = list(c.get('body').workspaces);
  if (workspaces === null || workspaces.length === 0) return invalid(c, 'ワークスペースを 1 つ以上指定してください');
  return c.json({ path: `/admin/invite/${await hubOf(c.env).createInvite(workspaces)}` }, 201);
});

adminApi.post('/people/approve', async (c) => done(c, await hubOf(c.env).approveInvite(text(c.get('body').invite))));

adminApi.post('/people/reject', async (c) => {
  await hubOf(c.env).removeInvite(text(c.get('body').invite));
  return c.json({});
});

adminApi.post('/people/workspaces', async (c) => {
  const workspaces = list(c.get('body').workspaces);
  if (workspaces === null) return invalid(c, 'workspaces は ID の並びにしてください');
  return done(c, await hubOf(c.env).setPersonWorkspaces(text(c.get('body').email), workspaces));
});

adminApi.post('/people/remove', async (c) => done(c, await hubOf(c.env).removePerson(text(c.get('body').email))));

// 共有ファイル

adminApi.get('/shared', async (c) => {
  const files = await hubOf(c.env).sharedList(ADMIN, c.req.query('workspace') ?? '');
  return files === null ? gone(c) : c.json({ files });
});

adminApi.post('/shared/delete', async (c) => {
  const { workspace, name } = c.get('body');
  return done(c, await hubOf(c.env).deleteShared(ADMIN, text(workspace), text(name)));
});

// アーティファクト

adminApi.get('/artifacts', async (c) => {
  const artifacts = await hubOf(c.env).artifactList(ADMIN, c.req.query('workspace') ?? '');
  return artifacts === null ? gone(c) : c.json({ artifacts });
});

// `version` の版に外部との通信を許す。省くと取り消す
adminApi.post('/artifacts/:id/network', async (c) => {
  const { version } = c.get('body');
  if (version !== undefined && !(typeof version === 'number' && Number.isInteger(version) && version > 0)) {
    return invalid(c, 'version は版の番号にしてください');
  }
  return done(c, await hubOf(c.env).setArtifactNetwork(ADMIN, c.req.param('id'), version ?? null));
});

adminApi.post('/artifacts/:id/delete', async (c) =>
  done(c, (await hubOf(c.env).deleteArtifact(ADMIN, c.req.param('id'))) !== null),
);
