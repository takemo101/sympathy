// 管理画面の入口：全部の応答に共通の守り（CSP・Origin の確認・ログイン）と、画面ごとの経路の組み込み
import { type Context, Hono } from 'hono';
import { hubOf } from '../env.ts';
import { sameSecret } from '../secret.ts';
import { artifactPages } from './artifact-routes.tsx';
import { signIn } from './auth.tsx';
import { LoginPage, NoticePage } from './auth-views.tsx';
import { chat } from './chat-routes.tsx';
import { type AdminEnv, notFound } from './common.tsx';
import { fileRoutes } from './file-routes.tsx';
import { fileViewRoutes } from './file-view-routes.tsx';
import { machines } from './machine-routes.tsx';
import { messageRoutes } from './message-routes.tsx';
import { people } from './people-routes.tsx';
import { endSession, startSession } from './session.ts';

export const admin = new Hono<AdminEnv>();

function contentPolicy(
  page: Exclude<AdminEnv['Variables']['page'], 'frame' | 'file'>,
  nonce: string,
  origin: string,
  embedded: boolean,
): string {
  // スクリプトは、同じサーバーの静的ファイルだけ。インラインと eval は許さない
  const base = `default-src 'none'; script-src 'self'; form-action 'self'; frame-ancestors ${embedded ? "'self'" : "'none'"}; base-uri 'none'`;
  const style = `style-src 'nonce-${nonce}'`;
  const stored = `${origin}/admin/files/`;
  const artifacts = `${origin}/admin/artifacts/`;
  switch (page) {
    // アーティファクトの画面は、状態の読み書きと、自分の枠だけ。枠が別の場所へ移るのも止める
    case 'artifact':
      return `${base}; ${style}; connect-src 'self'; frame-src ${artifacts}`;
    // 共有ファイルは、スクリプトが上げる。`frame-src` は、ファイルを見るモーダル
    case 'files':
      return `${base}; ${style}; connect-src 'self'; frame-src ${stored}`;
    // ファイルを見る画面（F35）。読むのは保管したファイルだけで、枠はその HTML を動かすもの
    case 'view':
      return `${base}; ${style}; img-src ${stored}; media-src ${stored}; frame-src ${stored}`;
    // Markdown は、会話の本文と同じく Mermaid のために style だけ緩め、外の読み込みは止めたまま
    case 'markdown':
      return `${base}; style-src 'unsafe-inline'; img-src data:`;
    // Mermaid は、図の中に `<style>` と `style` 属性を作るので、style だけ緩める。
    // 本文の `style` は無害化で落とし、外への読み込みは `default-src 'none'` が止める。
    // `frame-src` は、枠が自分で別の場所へ移るのも止める。画像と映像・音声は、添えたファイルだけを読む
    case 'chat':
      return `${base}; style-src 'unsafe-inline'; connect-src 'self'; img-src data: ${stored}; media-src ${stored}; frame-src ${origin}/admin/messages/ ${stored} ${artifacts}`;
    case undefined:
      return `${base}; ${style}; frame-src ${stored}`;
  }
}

admin.use('*', async (c, next) => {
  const nonce = crypto.randomUUID();
  c.set('nonce', nonce);
  await next();
  const page = c.get('page');
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  // 枠の文書は、自分の CSP と埋め込みの許可を持つ。添えたファイルは、何も実行させない CSP を持つ
  if (page === 'frame' || page === 'file') return;
  const embedded = c.get('embedded') === true;
  c.header('Content-Security-Policy', contentPolicy(page, nonce, new URL(c.req.url).origin, embedded));
  c.header('X-Frame-Options', embedded ? 'SAMEORIGIN' : 'DENY');
  // `no-referrer` にすると、ブラウザはフォームの POST の Origin を `null` にする
  c.header('Referrer-Policy', 'same-origin');
});

admin.use('*', async (c, next) => {
  if (c.req.method === 'POST' && c.req.header('Origin') !== new URL(c.req.url).origin) {
    return c.html(
      <NoticePage nonce={c.get('nonce')} title="操作を受け付けませんでした">
        画面を開き直して、もう一度操作してください。
      </NoticePage>,
      403,
    );
  }
  return next();
});

admin.use('*', signIn);

const loginPage = (c: Context<AdminEnv>, error: string | null, status: 200 | 401 | 429) =>
  c.html(<LoginPage nonce={c.get('nonce')} error={error} />, status);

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

admin.route('/', machines);
admin.route('/', messageRoutes);
admin.route('/', fileRoutes);
admin.route('/', fileViewRoutes);
admin.route('/chat', chat);
admin.route('/', people);
admin.route('/artifacts', artifactPages);

admin.all('*', notFound);
