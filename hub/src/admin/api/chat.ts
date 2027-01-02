// 会話の画面の値と操作
import { type Context, Hono } from 'hono';
import { LIMITS } from '../../../../shared/protocol.ts';
import { type MemberRules, NAME_MAX } from '../../chat.ts';
import { hubOf } from '../../env.ts';
import { nameOf } from '../../http-common.ts';
import type { ChatThread } from '../../hub-types.ts';
import { chatPath } from '../../paths.ts';
import type { AdminEnv } from '../common.tsx';
import { field, fieldList, textField } from '../form.ts';
import { done, doneOr404, missing, refused, withoutLogin } from './respond.ts';

/** 画面の文。CLI の口の `NAME_ERROR` とは言い回しが違う */
const FORM_NAME_ERROR = `名前は 1〜${NAME_MAX} 文字で入力してください。`;

export const chat = new Hono<AdminEnv>();

const publicThread = (thread: ChatThread): ChatThread => ({
  ...thread,
  messages: thread.messages.map(withoutLogin),
  files: thread.files.map(withoutLogin),
});

async function view(c: Context<AdminEnv>, workspace: string | null, session: string | null) {
  const found = await hubOf(c.env).chat(c.get('person'), workspace, session);
  if (found === null) return missing(c);
  const { current } = found;
  if (current === null) return c.json(found);
  // 選択肢はハブ全体のものなので、参加者の分だけを返す（ほかの人の端末のプロジェクト名を出さない）
  const options = Object.fromEntries(
    current.members.flatMap((m) => {
      const choices = current.options[m.address];
      return choices === undefined ? [] : [[m.address, choices]];
    }),
  );
  const thread = current.thread === null ? null : publicThread(current.thread);
  return c.json({ ...found, current: { ...current, options, thread } });
}

chat.get('/chat', (c) => view(c, null, null));

chat.get('/chat/:workspace', (c) => view(c, c.req.param('workspace'), null));

chat.get('/chat/:workspace/:session', (c) => view(c, c.req.param('workspace'), c.req.param('session')));

chat.get('/chat/:workspace/:session/live', async (c) => {
  const live = await hubOf(c.env).chatLive(c.get('person'), c.req.param('workspace'), c.req.param('session'));
  if (live === null) return missing(c);
  return c.json({ ...live, thread: publicThread(live.thread) });
});

chat.post('/chat', async (c) => {
  const name = nameOf((await c.req.parseBody()).name);
  if (name === null) return refused(c, FORM_NAME_ERROR);
  return done(c, chatPath(await hubOf(c.env).createWorkspace(name)));
});

// 名前は省ける。省くと、最初の指示から付く
chat.post('/chat/:workspace', async (c) => {
  const workspace = c.req.param('workspace');
  const name = field(await c.req.parseBody(), 'title').trim();
  if (name.length > NAME_MAX) return refused(c, FORM_NAME_ERROR);
  const session = await hubOf(c.env).createSession(c.get('person'), workspace, name);
  if (session === null) return missing(c);
  return done(c, chatPath(workspace, session));
});

chat.post('/chat/:workspace/members', async (c) => {
  const workspace = c.req.param('workspace');
  const data = await c.req.formData();
  const result = await hubOf(c.env).setMembers(c.get('person'), workspace, fieldList(data, 'member'));
  if (result === null) return missing(c);
  if (result.error !== null) return refused(c, result.error);
  return done(c);
});

chat.post('/chat/:workspace/title', async (c) => {
  const name = nameOf((await c.req.parseBody()).name);
  if (name === null) return refused(c, FORM_NAME_ERROR);
  return doneOr404(c, await hubOf(c.env).renameWorkspace(c.req.param('workspace'), name));
});

chat.post('/chat/:workspace/:session/title', async (c) => {
  const { workspace, session } = c.req.param();
  const name = nameOf((await c.req.parseBody()).name);
  if (name === null) return refused(c, FORM_NAME_ERROR);
  return doneOr404(c, await hubOf(c.env).renameSession(c.get('person'), workspace, session, name));
});

// 2 段の path は、下の「指示を送る」より先に置く
chat.post('/chat/:workspace/delete', async (c) =>
  doneOr404(c, await hubOf(c.env).deleteWorkspace(c.req.param('workspace')), '/admin/chat'),
);

chat.post('/chat/:workspace/rules', async (c) => {
  const workspace = c.req.param('workspace');
  const data = await c.req.formData();
  const text = (name: string): string => textField(data, name).trim();
  const readOnly = new Set(fieldList(data, 'readOnly'));
  const attach = new Set(fieldList(data, 'attach'));
  const rules: Record<string, MemberRules> = {};
  for (const address of fieldList(data, 'member')) {
    rules[address] = {
      role: text(`role:${address}`),
      readOnly: readOnly.has(address),
      attach: attach.has(address),
      model: text(`model:${address}`).slice(0, LIMITS.choice),
      effort: text(`effort:${address}`).slice(0, LIMITS.choice),
    };
  }
  const common = text('common');
  if ([common, ...Object.values(rules).map((r) => r.role)].some((value) => value.length > LIMITS.instructions)) {
    return refused(c, `指示と役割は、それぞれ ${LIMITS.instructions} 文字までです。`);
  }
  return doneOr404(c, await hubOf(c.env).setRules(c.get('person'), workspace, common, rules));
});

chat.post('/chat/:workspace/:session/delete', async (c) => {
  const { workspace, session } = c.req.param();
  return doneOr404(c, await hubOf(c.env).deleteSession(workspace, session), chatPath(workspace));
});

chat.post('/chat/:workspace/:session/models', async (c) => {
  const { workspace, session } = c.req.param();
  const data = await c.req.formData();
  const choices = Object.fromEntries(
    fieldList(data, 'member').map((address) => {
      const model = field(data, `model:${address}`).slice(0, LIMITS.choice);
      const effort = field(data, `effort:${address}`).slice(0, LIMITS.choice);
      return [address, { model, effort }];
    }),
  );
  return doneOr404(c, await hubOf(c.env).setSessionModels(c.get('person'), workspace, session, choices));
});

chat.post('/chat/:workspace/:session/talk', async (c) => {
  const { workspace, session } = c.req.param();
  const talk = (await c.req.parseBody()).talk === 'on';
  return doneOr404(c, await hubOf(c.env).setTalk(c.get('person'), workspace, session, talk));
});

chat.post('/chat/:workspace/:session/stop', async (c) => {
  const { workspace, session } = c.req.param();
  const { id } = await c.req.parseBody();
  return doneOr404(c, typeof id === 'string' && (await hubOf(c.env).stop(c.get('person'), workspace, session, id)));
});

chat.post('/chat/:workspace/:session', async (c) => {
  const { workspace, session } = c.req.param();
  const data = await c.req.formData();
  const result = await hubOf(c.env).sendAsOwner(
    c.get('person'),
    workspace,
    session,
    fieldList(data, 'to'),
    textField(data, 'body'),
    fieldList(data, 'file'),
    data.get('later') === 'on',
  );
  if (result === null) return missing(c);
  // 断ったときの打ちかけは、画面が持ったまま
  return result.error === null ? done(c) : refused(c, result.error);
});
