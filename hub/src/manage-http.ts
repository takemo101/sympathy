// 端末の CLI から、ワークスペースとセッションを作り、設定を変える（F19。docs/protocol.md「端末の操作（HTTP）」）。
// 機械のキーでは、端末の追加・失効・キー・許可と、削除はできない（画面か、管理者の鍵：admin-http.ts）
import { type Context, Hono } from 'hono';
import { LIMITS } from '../../shared/protocol.ts';
import { type MemberRules, NAME_MAX } from './chat.ts';
import { type Env, hubOf } from './env.ts';
import { ADMIN, type Person } from './people.ts';

/** `person` は、端末の持ち主。操作は、持ち主の画面でできる範囲に限る */
export type Manage = { Bindings: Env; Variables: { body: Record<string, unknown>; detail: boolean; person: Person } };

/** ワークスペースとセッションの操作。認証は、載せる側が行い、`person`・`detail`・`body` を決める */
export const workspaceRoutes = new Hono<Manage>();

export const manage = new Hono<Manage>();

export const fail = (c: Context, status: 400 | 401 | 403 | 404, error: string, message: string) =>
  c.json({ error, message }, status);
export const invalid = (c: Context, message: string) => fail(c, 400, 'bad_frame', message);
const missing = (c: Context) => fail(c, 404, 'not_found', 'ワークスペースかセッションがありません');

// 一覧は、投稿できる端末にも見せる。作る・変えるは、操作を許可した端末だけ
manage.use('*', async (c, next) => {
  const key = /^Bearer (.+)$/.exec(c.req.header('Authorization') ?? '')?.[1];
  const hub = hubOf(c.env);
  const machine = key === undefined ? null : await hub.machineOfKey(key);
  if (machine === null) return fail(c, 401, 'unauthorized', '機械のキーが無効です');
  const grants = await hub.grants(machine);
  const reading = c.req.method === 'GET';
  if (!(grants.manage || (reading && grants.reach))) {
    const need = reading ? '「ワークスペースの操作」か「他の端末への依頼」' : '「ワークスペースの操作」';
    return fail(c, 403, 'not_allowed', `持ち主が、管理画面の端末の設定で${need}を許可する必要があります`);
  }
  c.set('detail', grants.manage);
  c.set('person', grants.person);
  if (!reading) {
    const body = await jsonBody(c);
    if (body === null) return invalid(c, '本文が JSON ではありません');
    c.set('body', body);
  }
  await next();
});

/** 本文の JSON のオブジェクト。ほかの形なら null */
export async function jsonBody(c: Context): Promise<Record<string, unknown> | null> {
  const body: unknown = await c.req.json().catch(() => null);
  return typeof body !== 'object' || body === null || Array.isArray(body) ? null : (body as Record<string, unknown>);
}

/** 前後の空白を落とした名前。使えなければ null */
export const nameOf = (v: unknown): string | null => {
  const text = typeof v === 'string' ? v.trim() : '';
  return text === '' || text.length > NAME_MAX ? null : text;
};
export const textOf = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length <= max ? v : null);
export const addresses = (v: unknown): string[] | null => {
  if (v === undefined) return [];
  return Array.isArray(v) && v.length <= 100 && v.every((a) => typeof a === 'string') ? (v as string[]) : null;
};
export const NAME_ERROR = `名前は 1〜${NAME_MAX} 文字にしてください`;

workspaceRoutes.get('/', async (c) => {
  const workspaces = await hubOf(c.env).workspaceList(c.get('person'), c.get('detail'));
  return c.json({ workspaces });
});

const adminOnly = (c: Context) => fail(c, 403, 'not_allowed', 'ワークスペースの作成と全員への指示は、管理者だけです');

workspaceRoutes.post('/', async (c) => {
  if (c.get('person') !== ADMIN) return adminOnly(c);
  const name = nameOf(c.get('body').name);
  if (name === null) return invalid(c, NAME_ERROR);
  return c.json({ id: await hubOf(c.env).createWorkspace(name) }, 201);
});

workspaceRoutes.post('/:workspace', async (c) => {
  if (c.get('person') !== ADMIN) return adminOnly(c);
  const body = c.get('body');
  const change: { name?: string; instructions?: string } = {};
  if (body.name !== undefined) {
    const name = nameOf(body.name);
    if (name === null) return invalid(c, NAME_ERROR);
    change.name = name;
  }
  if (body.instructions !== undefined) {
    const instructions = textOf(body.instructions, LIMITS.instructions);
    if (instructions === null) return invalid(c, `指示は ${LIMITS.instructions} 文字までです`);
    change.instructions = instructions;
  }
  const done = await hubOf(c.env).updateWorkspace(c.get('person'), c.req.param('workspace'), change);
  return done ? c.json({}) : missing(c);
});

workspaceRoutes.post('/:workspace/members', async (c) => {
  const add = addresses(c.get('body').add);
  const remove = addresses(c.get('body').remove);
  if (add === null || remove === null) return invalid(c, 'add と remove は、宛先の並びにしてください');
  const result = await hubOf(c.env).changeMembers(c.get('person'), c.req.param('workspace'), add, remove);
  if (result === null) return missing(c);
  return result.error === null ? c.json({}) : invalid(c, result.error);
});

workspaceRoutes.post('/:workspace/member', async (c) => {
  const body = c.get('body');
  const change: { -readonly [K in keyof MemberRules]?: MemberRules[K] } = {};
  const limits = { role: LIMITS.instructions, model: LIMITS.choice, effort: LIMITS.choice } as const;
  for (const field of ['role', 'model', 'effort'] as const) {
    if (body[field] === undefined) continue;
    const text = textOf(body[field], limits[field]);
    if (text === null) return invalid(c, `${field} が長すぎるか、文字ではありません`);
    change[field] = text;
  }
  for (const field of ['readOnly', 'attach'] as const) {
    if (body[field] === undefined) continue;
    const value = body[field];
    if (typeof value !== 'boolean') return invalid(c, `${field} は true か false にしてください`);
    change[field] = value;
  }
  const address = textOf(body.address, 100);
  if (address === null) return invalid(c, 'address に宛先を指定してください');
  const done = await hubOf(c.env).updateMember(c.get('person'), c.req.param('workspace'), address, change);
  return done
    ? c.json({})
    : fail(c, 404, 'not_found', 'その宛先は、このワークスペースの、自分の端末の参加者ではありません');
});

workspaceRoutes.post('/:workspace/sessions', async (c) => {
  const { title = '', talk } = c.get('body');
  const text = textOf(title, NAME_MAX)?.trim();
  if (text === undefined || (talk !== undefined && typeof talk !== 'boolean')) {
    return invalid(c, `題は ${NAME_MAX} 文字まで、talk は true か false にしてください`);
  }
  const workspace = c.req.param('workspace');
  const hub = hubOf(c.env);
  const person = c.get('person');
  const id = await hub.createSession(person, workspace, text);
  if (id === null) return missing(c);
  if (talk !== undefined) await hub.setTalk(person, workspace, id, talk);
  return c.json({ id }, 201);
});

workspaceRoutes.post('/:workspace/sessions/:session', async (c) => {
  const { workspace, session } = c.req.param();
  const { title, talk } = c.get('body');
  const name = title === undefined ? undefined : nameOf(title);
  if (name === null || (talk !== undefined && typeof talk !== 'boolean')) {
    return invalid(c, `${NAME_ERROR}。talk は true か false にしてください`);
  }
  const hub = hubOf(c.env);
  const person = c.get('person');
  if (name !== undefined && !(await hub.renameSession(person, workspace, session, name))) return missing(c);
  if (talk !== undefined && !(await hub.setTalk(person, workspace, session, talk))) return missing(c);
  return c.json({});
});

// 認証の後に、操作を載せる
manage.route('/', workspaceRoutes);
