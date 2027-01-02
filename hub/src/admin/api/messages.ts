// 履歴・メッセージ・受信箱の値と操作
import { Hono } from 'hono';
import type { InboxData, MessageData, MessagesData } from '../../api/messages.ts';
import { hubOf } from '../../env.ts';
import { scopeOf } from '../../http-common.ts';
import type { AdminEnv } from '../common.tsx';
import { doneOr404, missing, withoutLogin } from './respond.ts';

export const messages = new Hono<AdminEnv>();

messages.get('/messages', async (c) => {
  const list = await hubOf(c.env).latestMessages(c.get('person'), scopeOf(c));
  return list === null ? missing(c) : c.json({ messages: list } satisfies MessagesData);
});

messages.get('/messages/:id', async (c) => {
  const message = await hubOf(c.env).shownMessage(c.get('person'), c.req.param('id'));
  return message === null ? missing(c) : c.json({ message: withoutLogin(message) } satisfies MessageData);
});

messages.post('/messages/:id/delete', async (c) =>
  doneOr404(c, await hubOf(c.env).deleteMessage(c.req.param('id')), '/admin/messages'),
);

messages.get('/inbox', async (c) => {
  const rows = await hubOf(c.env).inboxPage(c.get('person'), scopeOf(c));
  return rows === null ? missing(c) : c.json({ rows } satisfies InboxData);
});

messages.post('/inbox/:id/cancel', async (c) => {
  const cancelled = await hubOf(c.env).inboxCancel(c.get('person'), c.req.param('id'));
  // 絞り込んでいた一覧に戻る
  return doneOr404(c, cancelled, `/admin/inbox${new URL(c.req.url).search}`);
});
