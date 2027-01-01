// 履歴・メッセージ 1 件・受信箱の画面と操作
import { Hono } from 'hono';
import { hubOf } from '../env.ts';
import { parseMarkdown } from '../fences.ts';
import { scopeOf } from '../http-common.ts';
import { type AdminEnv, framed, notFound, shellOf } from './common.tsx';
import { FRAME_CSP, FRAME_HEAD } from './frame.ts';
import { InboxPage, MessagePage, MessagesPage } from './message-views.tsx';

export const messageRoutes = new Hono<AdminEnv>();

messageRoutes.get('/messages', async (c) => {
  const scope = scopeOf(c);
  const messages = await hubOf(c.env).latestMessages(c.get('person'), scope);
  if (messages === null) return notFound(c);
  return c.html(<MessagesPage shell={await shellOf(c)} messages={messages} scope={scope} />);
});

messageRoutes.get('/messages/:id', async (c) => {
  const message = await hubOf(c.env).shownMessage(c.get('person'), c.req.param('id'));
  if (message === null) return notFound(c);
  return c.html(<MessagePage shell={await shellOf(c)} message={message} />);
});

messageRoutes.get('/messages/:id/frame/:n', async (c) => {
  const message = await hubOf(c.env).message(c.get('person'), c.req.param('id'));
  const fence = message === null ? undefined : parseMarkdown(message.body).html[Number(c.req.param('n'))];
  if (fence === undefined) return notFound(c);
  return framed(c, FRAME_CSP, `${FRAME_HEAD}${fence.text}`);
});

messageRoutes.post('/messages/:id/delete', async (c) => {
  if (!(await hubOf(c.env).deleteMessage(c.req.param('id')))) return notFound(c);
  return c.redirect('/admin/messages', 303);
});

messageRoutes.get('/inbox', async (c) => {
  const scope = scopeOf(c);
  const rows = await hubOf(c.env).inboxPage(c.get('person'), scope);
  if (rows === null) return notFound(c);
  return c.html(<InboxPage shell={await shellOf(c)} rows={rows} scope={scope} />);
});

messageRoutes.post('/inbox/:id/cancel', async (c) => {
  if (!(await hubOf(c.env).inboxCancel(c.get('person'), c.req.param('id')))) return notFound(c);
  return c.redirect(`/admin/inbox${new URL(c.req.url).search}`, 303);
});
