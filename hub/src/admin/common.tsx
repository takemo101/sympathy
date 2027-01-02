// 経路で共通のもの：コンテキストの型と、応答の決まった形
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { LIMITS } from '../../../shared/protocol.ts';
import type { Env } from '../env.ts';
import type { Person } from '../people.ts';
import { MISSING, missing } from './api/respond.ts';
import { NoticePage } from './auth-views.tsx';

export type AdminEnv = {
  Bindings: Env;
  Variables: {
    token: string;
    /** 誰として操作するか（`ADMIN` は管理者）と、招待した人も使うハブでのログインのメールアドレス */
    person: Person;
    email: string | null;
    /** 画面の CSP を付けない応答。`frame`：本文の HTML を動かす枠の文書、`file`：添えたファイル */
    page?: 'frame' | 'file';
  };
};

/** 画面の値と操作の口（`/admin/api`）。断るときも JSON で返す */
export const isApi = (c: Context<AdminEnv>): boolean =>
  c.req.path === '/admin/api' || c.req.path.startsWith('/admin/api/');

export const notFound = (c: Context<AdminEnv>) =>
  isApi(c)
    ? missing(c)
    : c.html(
        <NoticePage title="見つかりません" back="/admin">
          {MISSING}
        </NoticePage>,
        404,
      );

/** 枠の中で開くはずの応答を、直に開いた。`Sec-Fetch-Dest` を送らないブラウザは、そのまま通す */
export const openedDirectly = (c: Context<AdminEnv>): boolean => {
  const dest = c.req.header('Sec-Fetch-Dest');
  return dest !== undefined && dest !== 'iframe';
};

/** アーティファクトのアプリの橋渡しが送る JSON。大きすぎる本文は、読み切る前に断る */
export const appBody = bodyLimit({
  maxSize: LIMITS.appRequest,
  onError: (c) => c.json({ message: '要求が大きすぎます' }, 413),
});
/** 橋渡しの口で、アーティファクトがない（見えない）ときの本文 */
export const ARTIFACT_MISSING = { message: 'アーティファクトがありません' };

/**
 * 非信頼の HTML を動かす枠の文書。画面の CSP は付けず（`page: 'frame'`）、枠だけの CSP を付ける。
 * 参照元と DNS の先読みで、中身が外へ知らせる経路を閉じる
 */
export const framed = (c: Context<AdminEnv>, csp: string, html: string) => {
  c.set('page', 'frame');
  c.header('Content-Security-Policy', csp);
  c.header('X-Frame-Options', 'SAMEORIGIN');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-DNS-Prefetch-Control', 'off');
  return c.html(html);
};
