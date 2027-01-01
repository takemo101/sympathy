import { type Context, Hono } from 'hono';
import { mentionsIn } from '../../../shared/mention.ts';
import { LIMITS } from '../../../shared/protocol.ts';
import { type MemberRules, NAME_MAX } from '../chat.ts';
import { hubOf } from '../env.ts';
import { nameOf } from '../http-common.ts';
import type { ChatForm } from './chat-common.tsx';
import { ChatLive, ChatPage } from './chat-views.tsx';
import { type AdminEnv, notFound, shellOf } from './common.tsx';
import { field, textField } from './form.ts';
import { chatPath } from './paths.ts';

/** 画面の文。CLI の口の `NAME_ERROR` とは言い回しが違う */
const FORM_NAME_ERROR = `名前は 1〜${NAME_MAX} 文字で入力してください。`;

/** ログインと Origin の確認は、呼び出し元の `admin` がこの手前で行う */
export const chat = new Hono<AdminEnv>();

async function show(
  c: Context<AdminEnv>,
  workspaceId: string | null,
  sessionId: string | null,
  form: ChatForm = {},
  status: 200 | 400 = 200,
) {
  const hub = hubOf(c.env);
  const view = await hub.chat(c.get('person'), workspaceId, sessionId);
  if (view === null) return notFound(c);
  if (view.current?.thread != null) c.set('page', 'chat');
  return c.html(<ChatPage shell={await shellOf(c)} view={view} form={form} />, status);
}

chat.get('/', (c) => show(c, null, null));

chat.post('/', async (c) => {
  const name = nameOf((await c.req.parseBody()).name);
  if (name === null) return show(c, null, null, { workspaceError: FORM_NAME_ERROR }, 400);
  return c.redirect(chatPath(await hubOf(c.env).createWorkspace(name)), 303);
});

chat.get('/:workspace', (c) => show(c, c.req.param('workspace'), null));

// 名前は省ける。省くと、最初の指示から付く
chat.post('/:workspace', async (c) => {
  const workspace = c.req.param('workspace');
  const name = field(await c.req.parseBody(), 'title').trim();
  if (name.length > NAME_MAX) return show(c, workspace, null, { sessionError: FORM_NAME_ERROR }, 400);
  const session = await hubOf(c.env).createSession(c.get('person'), workspace, name);
  if (session === null) return notFound(c);
  return c.redirect(chatPath(workspace, session), 303);
});

chat.post('/:workspace/members', async (c) => {
  const workspace = c.req.param('workspace');
  const data = await c.req.formData();
  const result = await hubOf(c.env).setMembers(c.get('person'), workspace, data.getAll('member').map(String));
  if (result === null) return notFound(c);
  if (result.error !== null) return show(c, workspace, null, { memberError: result.error }, 400);
  // 会話の画面から変えたときは、そこへ戻る
  return c.redirect(chatPath(workspace, field(data, 'session')), 303);
});

chat.post('/:workspace/title', async (c) => {
  const workspace = c.req.param('workspace');
  const name = nameOf((await c.req.parseBody()).name);
  if (name === null) return show(c, workspace, null, { renameError: FORM_NAME_ERROR }, 400);
  if (!(await hubOf(c.env).renameWorkspace(workspace, name))) return notFound(c);
  return c.redirect(chatPath(workspace), 303);
});

chat.post('/:workspace/:session/title', async (c) => {
  const { workspace, session } = c.req.param();
  const name = nameOf((await c.req.parseBody()).name);
  if (name === null) return show(c, workspace, session, { renameError: FORM_NAME_ERROR }, 400);
  if (!(await hubOf(c.env).renameSession(c.get('person'), workspace, session, name))) return notFound(c);
  return c.redirect(chatPath(workspace, session), 303);
});

// 2 段の path は、下の「指示を送る」より先に置く
chat.post('/:workspace/delete', async (c) => {
  if (!(await hubOf(c.env).deleteWorkspace(c.req.param('workspace')))) return notFound(c);
  return c.redirect('/admin/chat', 303);
});

chat.post('/:workspace/rules', async (c) => {
  const workspace = c.req.param('workspace');
  const data = await c.req.formData();
  const text = (name: string): string => textField(data, name).trim();
  const readOnly = new Set(data.getAll('readOnly').map(String));
  const attach = new Set(data.getAll('attach').map(String));
  const rules: Record<string, MemberRules> = {};
  for (const address of data.getAll('member').map(String)) {
    rules[address] = {
      role: text(`role:${address}`),
      readOnly: readOnly.has(address),
      attach: attach.has(address),
      model: text(`model:${address}`).slice(0, LIMITS.choice),
      effort: text(`effort:${address}`).slice(0, LIMITS.choice),
    };
  }
  const common = text('common');
  const session = text('session');
  if ([common, ...Object.values(rules).map((r) => r.role)].some((value) => value.length > LIMITS.instructions)) {
    const error = `指示と役割は、それぞれ ${LIMITS.instructions} 文字までです。`;
    return show(c, workspace, session === '' ? null : session, { rulesError: error }, 400);
  }
  if (!(await hubOf(c.env).setRules(c.get('person'), workspace, common, rules))) return notFound(c);
  return c.redirect(chatPath(workspace, session), 303);
});

chat.post('/:workspace/:session/delete', async (c) => {
  const { workspace, session } = c.req.param();
  if (!(await hubOf(c.env).deleteSession(workspace, session))) return notFound(c);
  return c.redirect(chatPath(workspace), 303);
});

chat.post('/:workspace/:session/models', async (c) => {
  const { workspace, session } = c.req.param();
  const data = await c.req.formData();
  const choices = Object.fromEntries(
    data
      .getAll('member')
      .map(String)
      .map((address) => {
        const model = field(data, `model:${address}`).slice(0, LIMITS.choice);
        const effort = field(data, `effort:${address}`).slice(0, LIMITS.choice);
        return [address, { model, effort }];
      }),
  );
  if (!(await hubOf(c.env).setSessionModels(c.get('person'), workspace, session, choices))) return notFound(c);
  return c.redirect(chatPath(workspace, session), 303);
});

chat.post('/:workspace/:session/talk', async (c) => {
  const { workspace, session } = c.req.param();
  const talk = (await c.req.parseBody()).talk === 'on';
  if (!(await hubOf(c.env).setTalk(c.get('person'), workspace, session, talk))) return notFound(c);
  return c.redirect(chatPath(workspace, session), 303);
});

chat.post('/:workspace/:session/stop', async (c) => {
  const { workspace, session } = c.req.param();
  const { id } = await c.req.parseBody();
  if (typeof id !== 'string' || !(await hubOf(c.env).stop(c.get('person'), workspace, session, id))) return notFound(c);
  return c.redirect(chatPath(workspace, session), 303);
});

chat.get('/:workspace/:session', (c) =>
  show(c, c.req.param('workspace'), c.req.param('session'), { to: c.req.queries('to') }),
);

chat.get('/:workspace/:session/live', async (c) => {
  const live = await hubOf(c.env).chatLive(c.get('person'), c.req.param('workspace'), c.req.param('session'));
  if (live === null) return notFound(c);
  const { workspace, session } = c.req.param();
  return c.html(<ChatLive live={live} session={chatPath(workspace, session)} />);
});

chat.post('/:workspace/:session', async (c) => {
  const { workspace, session } = c.req.param();
  const data = await c.req.formData();
  const to = data.getAll('to').map(String);
  const body = textField(data, 'body');
  const later = data.get('later') === 'on';
  const result = await hubOf(c.env).sendAsOwner(
    c.get('person'),
    workspace,
    session,
    to,
    body,
    data.getAll('file').map(String),
    later,
  );
  if (result === null) return notFound(c);
  const { error } = result;
  // 共有ファイルは本文の `#` で添わるので、上げた添付として残さない
  const files = result.files.filter((file) => file.version === undefined);
  if (error !== null) return show(c, workspace, session, { to, body, files, later, sendError: error }, 400);
  // `sent` は、画面に書きかけの控えを捨てさせる
  // 本文のメンションで付いた宛先は引き継がない（次の指示が、同じ相手にも飛ばないように）
  const mentioned = mentionsIn(body);
  const kept = to.filter((address) => !mentioned.has(address));
  const query = new URLSearchParams([...kept.map((address) => ['to', address]), ['sent', '1']]);
  return c.redirect(`${chatPath(workspace, session)}?${query}`, 303);
});
