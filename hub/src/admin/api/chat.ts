// 会話の画面の値と操作
import { Hono } from 'hono';
import { NAME_MAX } from '../../chat.ts';
import { hubOf } from '../../env.ts';
import { nameOf } from '../../http-common.ts';
import { chatPath } from '../../paths.ts';
import type { AdminEnv } from '../common.tsx';
import { field } from '../form.ts';
import { done, missing, refused } from './respond.ts';

/** 画面の文。CLI の口の `NAME_ERROR` とは言い回しが違う */
const FORM_NAME_ERROR = `名前は 1〜${NAME_MAX} 文字で入力してください。`;

export const chat = new Hono<AdminEnv>();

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
