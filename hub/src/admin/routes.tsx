// 管理画面の入口：全部の応答に共通の守り（CSP・Origin の確認・ログイン）と、画面ごとの経路の組み込み
import { type Context, Hono } from 'hono';
import { hubOf } from '../env.ts';
import { sameSecret } from '../secret.ts';
import { api } from './api/index.ts';
import { refused } from './api/respond.ts';
import { artifactPages } from './artifact-routes.tsx';
import { signIn } from './auth.tsx';
import { LoginPage, NoticePage } from './auth-views.tsx';
import { chat } from './chat-routes.tsx';
import { type AdminEnv, isApi, notFound } from './common.tsx';
import { fileRoutes } from './file-routes.tsx';
import { fileViewRoutes } from './file-view-routes.tsx';
import { machines } from './machine-routes.tsx';
import { messageRoutes } from './message-routes.tsx';
import { people } from './people-routes.tsx';
import { endSession, startSession } from './session.ts';
import { AppPage } from './shell.tsx';

export const admin = new Hono<AdminEnv>();

/**
 * 画面の CSP は 1 つ（1 ページのアプリは、移っても読み直さないので、画面ごとに変えられない。ADR-0037）。
 * スクリプトは同じサーバーの静的ファイルだけで、インラインと eval は許さない。`style-src` の `'unsafe-inline'` は、
 * Mermaid が図の中に作る `<style>` と `style` 属性のため。本文の `style` は無害化で落とし、
 * 外への読み込みは `default-src 'none'` が止める。`frame-src` は、枠が自分で別の場所へ移るのも止める
 */
function contentPolicy(origin: string): string {
  const stored = `${origin}/admin/files/`;
  return [
    "default-src 'none'",
    "script-src 'self'",
    `style-src ${origin}/static/ 'unsafe-inline'`,
    "connect-src 'self'",
    `img-src data: ${stored}`,
    `media-src ${stored}`,
    `frame-src ${origin}/admin/messages/ ${stored} ${origin}/admin/artifacts/`,
    "form-action 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join('; ');
}

admin.use('*', async (c, next) => {
  await next();
  const page = c.get('page');
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  // 枠の文書は、自分の CSP と埋め込みの許可を持つ。添えたファイルは、何も実行させない CSP を持つ
  if (page === 'frame' || page === 'file') return;
  c.header('Content-Security-Policy', contentPolicy(new URL(c.req.url).origin));
  c.header('X-Frame-Options', 'DENY');
  // `no-referrer` にすると、ブラウザはフォームの POST の Origin を `null` にする
  c.header('Referrer-Policy', 'same-origin');
});

admin.use('*', async (c, next) => {
  if (c.req.method === 'POST' && c.req.header('Origin') !== new URL(c.req.url).origin) {
    const text = '画面を開き直して、もう一度操作してください。';
    if (isApi(c)) return refused(c, text, 403);
    return c.html(<NoticePage title="操作を受け付けませんでした">{text}</NoticePage>, 403);
  }
  return next();
});

admin.use('*', signIn);

const loginPage = (c: Context<AdminEnv>, error: string | null, status: 200 | 401 | 429) =>
  c.html(<LoginPage error={error} />, status);

admin.get('/login', (c) => loginPage(c, null, 200));

admin.post('/login', async (c) => {
  const { token: given } = await c.req.parseBody();
  const valid = typeof given === 'string' && (await sameSecret(given, c.get('token')));
  const ip = c.req.header('CF-Connecting-IP') ?? 'unknown';
  const result = await hubOf(c.env).loginAttempt(ip, valid);
  if (result === 'blocked') return loginPage(c, '失敗が続いたため、15 分ほど待ってから試してください。', 429);
  if (result === 'denied') return loginPage(c, 'トークンが違います。', 401);
  await startSession(c, c.get('token'));
  return c.redirect('/admin/chat', 303);
});

// 期限が切れた後でも Cookie を消せるように、ログインの確認より前に置く
admin.post('/logout', (c) => {
  endSession(c);
  return c.redirect('/admin/login', 303);
});

admin.route('/api', api);
admin.route('/', machines);
admin.route('/', messageRoutes);
admin.route('/', fileRoutes);
admin.route('/', fileViewRoutes);
admin.route('/chat', chat);
admin.route('/', people);
admin.route('/artifacts', artifactPages);

// 残りのページの URL は、全部同じアプリを返す
admin.get('*', (c) => c.html(<AppPage />));
admin.all('*', notFound);
