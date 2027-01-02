// 画面を開いた人を確かめる（F20）。1 人で使うハブは管理トークン、招待した人も使うハブは Cloudflare Access のログイン
import type { MiddlewareHandler } from 'hono';
import { NAME_PATTERN } from '../../../shared/protocol.ts';
import { loginEmail, multiUser } from '../access.ts';
import { hubOf } from '../env.ts';
import { ADMIN } from '../people.ts';
import { NoticePage } from './auth-views.tsx';
import { type AdminEnv, isApi, notFound } from './common.tsx';
import { hasSession } from './session.ts';

// ワークスペースとセッションの ID は UUID。`delete` や `title` を、セッションの ID と読み違えない
const ID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const INVITE_LINK = '/invite/[A-Za-z0-9_-]+';

/**
 * 招待された人が使える経路。載っていない経路は、管理者だけ。
 * どれを見せるか・変えられるかは、各操作がハブで「誰として」を確かめる
 */
const MEMBER_ROUTES: Readonly<Record<string, readonly RegExp[]>> = {
  GET: [
    '',
    '/nav',
    '/chat',
    `/chat/${ID}(?:/${ID}(?:/live)?)?`,
    `/machines(?:/${NAME_PATTERN}(?:/revoke)?)?`,
    `/projects/${NAME_PATTERN}/${NAME_PATTERN}`,
    `/messages(?:/${ID}(?:/frame/\\d+)?)?`,
    `/files(?:/${ID}(?:/(?:view|frame|pdf))?)?`,
    '/inbox',
    `/artifacts(?:/new|/${ID}(?:/(?:frame|state|files(?:/content)?))?)?`,
    INVITE_LINK,
  ].map((p) => new RegExp(`^/admin${p}$`)),
  POST: [
    `/chat/${ID}(?:/(?:members|rules|${ID}(?:/(?:title|models|talk|stop))?))?`,
    `/machines(?:/${NAME_PATTERN}/(?:rekey|rotation|reach|manage|revoke))?`,
    '/files',
    // 削除（`/shared/delete`）は、管理者だけ
    '/shared',
    `/inbox/${ID}/cancel`,
    `/artifacts(?:/from-message|/${ID}/(?:state|db|errors|presence|send|files))?`,
    INVITE_LINK,
  ].map((p) => new RegExp(`^/admin${p}$`)),
};

const INVITE = new RegExp(`^/admin${INVITE_LINK}$`);

const MIN_TOKEN = 32;

const refused401 = (c: Parameters<MiddlewareHandler<AdminEnv>>[0]) =>
  c.json({ error: 'ログインの期限が切れました' }, 401);

export const signIn: MiddlewareHandler<AdminEnv> = async (c, next) => {
  const notice = (status: 401 | 403 | 503, title: string, text: string, logout?: true) =>
    // 画面の値の口は、画面がログインの期限切れ（401）と、それ以外を読み分ける
    isApi(c)
      ? c.json({ error: text }, status)
      : c.html(
          <NoticePage title={title} back={logout && '/cdn-cgi/access/logout'} backLabel="別のアカウントでログイン">
            {text}
          </NoticePage>,
          status,
        );
  // 値の口は、同じ名前の画面と同じ扱いにする
  const path = c.req.path.replace(/^\/admin\/api(?=\/|$)/, '/admin').replace(/\/+$/, '');
  const loggingInOrOut = path === '/admin/login' || path === '/admin/logout';

  if (!multiUser(c.env)) {
    const token = c.env.ADMIN_TOKEN;
    if (token === undefined || token.length < MIN_TOKEN) {
      return notice(
        503,
        '管理画面は使えません',
        `Workers の秘密 ADMIN_TOKEN を ${MIN_TOKEN} 文字以上で設定してください。`,
      );
    }
    c.set('token', token);
    c.set('person', ADMIN);
    c.set('email', null);
    if (!loggingInOrOut && !(await hasSession(c, token))) {
      return isApi(c) ? refused401(c) : c.redirect('/admin/login', 303);
    }
    return next();
  }

  // 招待した人も使うハブ：管理トークンでは入れない
  const email = await loginEmail(c.env, c.req.raw);
  if (email === null) {
    return notice(401, 'ログインを確かめられません', 'Cloudflare Access のログインから開いてください。');
  }
  c.set('email', email);
  if (loggingInOrOut) return c.redirect('/admin/chat', 303);
  if (email === c.env.ADMIN_EMAIL?.toLowerCase()) {
    c.set('person', ADMIN);
    return next();
  }
  if ((await hubOf(c.env).memberName(email)) === null) {
    // まだ招待されていない人が開けるのは、招待リンクだけ
    if (!INVITE.test(path)) {
      const text = `${email} は、このハブに招待されていません。管理者に招待リンクをもらってください。`;
      return notice(403, '招待が必要です', text, true);
    }
    c.set('person', email);
    return next();
  }
  c.set('person', email);
  if (!MEMBER_ROUTES[c.req.method]?.some((route) => route.test(path))) return notFound(c);
  return next();
};
