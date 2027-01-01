import type { Context } from 'hono';
import { multiUser } from '../access.ts';
import { type Env, hubOf } from '../env.ts';
import { ADMIN, type Person } from '../people.ts';
import { NoticePage } from './auth-views.tsx';

/**
 * CSP は応答の種類で変える。`copy`：コピーのボタンだけ。`chat`：本文の描画と読み直し。
 * `files`：共有ファイルを上げる、
 * `frame`：本文の HTML を動かす枠の文書、`file`：添えたファイル（どちらも画面の CSP は付けない）
 */
export type AdminEnv = {
  Bindings: Env;
  Variables: {
    nonce: string;
    token: string;
    /** 誰として操作するか（`ADMIN` は管理者）と、招待した人も使うハブでのログインのメールアドレス */
    person: Person;
    email: string | null;
    page?: 'chat' | 'files' | 'frame' | 'file' | 'artifact';
  };
};

export const notFound = (c: Context<AdminEnv>) =>
  c.html(
    <NoticePage nonce={c.get('nonce')} title="見つかりません" back="/admin">
      対象は削除されたか、存在しません。
    </NoticePage>,
    404,
  );

/** どの画面にも要るもの：移動先と、見ている人 */
export const shellOf = async (c: Context<AdminEnv>) => {
  const person = c.get('person');
  const viewer = { admin: person === ADMIN, team: multiUser(c.env), email: c.get('email') };
  return { nonce: c.get('nonce'), nav: await hubOf(c.env).nav(person), viewer };
};
