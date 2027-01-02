// 招待リンク（F20）。まだ招待されていない人は画面の値の口を使えないので、サーバーで描く。招待した人も使うハブでだけ開く
import { Hono, type MiddlewareHandler } from 'hono';
import { multiUser } from '../access.ts';
import { hubOf } from '../env.ts';
import { ADMIN, JOIN_NAME_MAX } from '../people.ts';
import { NoticePage } from './auth-views.tsx';
import { type AdminEnv, notFound } from './common.tsx';
import { field } from './form.ts';
import { JoinPage } from './people-views.tsx';

export const people = new Hono<AdminEnv>();

const teamOnly: MiddlewareHandler<AdminEnv> = async (c, next) => (multiUser(c.env) ? next() : notFound(c));
people.use('/invite/*', teamOnly);

/** 招待リンク。使えるのは、まだ誰も申し込んでいない間だけ */
people.get('/invite/:secret', async (c) => {
  const email = c.get('email') ?? '';
  const invite = await hubOf(c.env).inviteOf(c.req.param('secret'));
  const notice = (title: string, text: string) => <NoticePage title={title}>{text}</NoticePage>;
  if (c.get('person') === ADMIN)
    return c.html(notice('招待リンク', 'あなたは管理者です。招待する人に送ってください。'));
  if (invite?.claim?.email === email) {
    return c.html(notice('承認を待っています', '管理者の承認後に使えます。'));
  }
  if (invite === null || invite.claim !== null) {
    return c.html(
      notice('この招待は使えません', '期限が切れたか、使われたリンクです。管理者に作り直してもらってください。'),
      404,
    );
  }
  return c.html(<JoinPage action={new URL(c.req.url).pathname} email={email} />);
});

people.post('/invite/:secret', async (c) => {
  const email = c.get('email') ?? '';
  const name = field(await c.req.parseBody(), 'name').trim();
  if (name === '' || name.length > JOIN_NAME_MAX || /\p{Cc}/u.test(name)) return c.redirect(c.req.path, 303);
  if (c.get('person') !== ADMIN) await hubOf(c.env).claimInvite(c.req.param('secret'), email, name);
  return c.redirect(c.req.path, 303);
});
