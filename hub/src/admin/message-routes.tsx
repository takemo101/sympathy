// 本文の ```html ブロックを動かす枠の文書
import { Hono } from 'hono';
import { hubOf } from '../env.ts';
import { parseMarkdown } from '../fences.ts';
import { type AdminEnv, framed, notFound } from './common.tsx';
import { FRAME_CSP, FRAME_HEAD } from './frame.ts';

export const messageRoutes = new Hono<AdminEnv>();

messageRoutes.get('/messages/:id/frame/:n', async (c) => {
  const message = await hubOf(c.env).message(c.get('person'), c.req.param('id'));
  const fence = message === null ? undefined : parseMarkdown(message.body).html[Number(c.req.param('n'))];
  if (fence === undefined) return notFound(c);
  return framed(c, FRAME_CSP, `${FRAME_HEAD}${fence.text}`);
});
