// 招待と、人の管理（F20）。招待した人も使うハブでだけ開く。`/people` は管理者だけ（auth.tsx の一覧にない）
import { Hono } from 'hono';
import { multiUser } from '../access.ts';
import { hubOf } from '../env.ts';
import { ADMIN } from '../people.ts';
import { NoticePage } from './auth-views.tsx';
import { type AdminEnv, notFound, shellOf } from './common.tsx';
import { InvitePage, JoinPage, PeoplePage } from './people-views.tsx';

const NAME_MAX = 40;

export const people = new Hono<AdminEnv>();

people.use('/people/*', async (c, next) => (multiUser(c.env) ? next() : notFound(c)));
people.use('/invite/*', async (c, next) => (multiUser(c.env) ? next() : notFound(c)));

/** 一覧。`?person=` があれば、その人の設定を開く */
people.get('/people', async (c) => {
  const data = await hubOf(c.env).peopleList();
  const email = c.req.query('person');
  const selected = data.people.find((p) => p.email === email);
  if (email !== undefined && selected === undefined) return notFound(c);
  return c.html(<PeoplePage shell={await shellOf(c)} data={data} selected={selected} />);
});

people.post('/people/invite', async (c) => {
  const workspaces = (await c.req.formData()).getAll('workspace').map(String);
  if (workspaces.length === 0) {
    const data = await hubOf(c.env).peopleList();
    const error = 'ワークスペースを 1 つ以上選んでください。';
    return c.html(<PeoplePage shell={await shellOf(c)} data={data} inviteError={error} />, 400);
  }
  const secret = await hubOf(c.env).createInvite(workspaces);
  const link = `${new URL(c.req.url).origin}/admin/invite/${secret}`;
  return c.html(<InvitePage shell={await shellOf(c)} link={link} />);
});

const field = (body: Record<string, unknown>, name: string): string => {
  const value = body[name];
  return typeof value === 'string' ? value : '';
};

people.post('/people/approve', async (c) => {
  if (!(await hubOf(c.env).approveInvite(field(await c.req.parseBody(), 'invite')))) return notFound(c);
  return c.redirect('/admin/people', 303);
});

people.post('/people/reject', async (c) => {
  await hubOf(c.env).removeInvite(field(await c.req.parseBody(), 'invite'));
  return c.redirect('/admin/people', 303);
});

people.post('/people/workspaces', async (c) => {
  const data = await c.req.formData();
  const email = String(data.get('email') ?? '');
  const done = await hubOf(c.env).setPersonWorkspaces(email, data.getAll('workspace').map(String));
  return done ? c.redirect('/admin/people', 303) : notFound(c);
});

people.post('/people/remove', async (c) => {
  if (!(await hubOf(c.env).removePerson(field(await c.req.parseBody(), 'email')))) return notFound(c);
  return c.redirect('/admin/people', 303);
});

/** 招待リンク。使えるのは、まだ誰も申し込んでいない間だけ */
people.get('/invite/:secret', async (c) => {
  const nonce = c.get('nonce');
  const email = c.get('email') ?? '';
  const invite = await hubOf(c.env).inviteOf(c.req.param('secret'));
  const notice = (title: string, text: string) => (
    <NoticePage nonce={nonce} title={title}>
      {text}
    </NoticePage>
  );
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
  return c.html(<JoinPage nonce={nonce} action={new URL(c.req.url).pathname} email={email} />);
});

people.post('/invite/:secret', async (c) => {
  const email = c.get('email') ?? '';
  const name = field(await c.req.parseBody(), 'name').trim();
  if (name === '' || name.length > NAME_MAX || /\p{Cc}/u.test(name)) return c.redirect(c.req.path, 303);
  if (c.get('person') !== ADMIN) await hubOf(c.env).claimInvite(c.req.param('secret'), email, name);
  return c.redirect(c.req.path, 303);
});
