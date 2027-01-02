// `/admin/api` の応答の決まった形（型は api/result.ts）
import type { Context } from 'hono';
import type { Done, Failed } from '../../api/result.ts';
import type { AdminEnv } from '../common.tsx';

export const MISSING = '対象は削除されたか、存在しません。';

/** 画面に要らない、人のログインの名前（メールアドレス）は返さない。呼び方はハブが組んだ `fromLabel` などにある */
export const withoutLogin = <T extends { readonly person: string }>(item: T): T => ({ ...item, person: '' });

export const done = (c: Context<AdminEnv>, to?: string) =>
  c.json((to === undefined ? { ok: true } : { ok: true, to }) satisfies Done);

export const refused = (c: Context<AdminEnv>, error: string, status: 400 | 403 | 409 | 429 = 400) =>
  c.json({ error } satisfies Failed, status);

export const missing = (c: Context<AdminEnv>) => c.json({ error: MISSING } satisfies Failed, 404);

/** 操作の結果：できたら完了。対象がない・してはいけないなら、区別せずに 404 */
export const doneOr404 = (c: Context<AdminEnv>, ok: boolean, to?: string) => (ok ? done(c, to) : missing(c));
