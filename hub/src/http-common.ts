// HTTP の口（*-http.ts と管理画面）で共通の、認証・本文と値の検査・失敗の形
import type { Context } from 'hono';
import { type Fields, isFields } from '../../shared/json.ts';
import { NAME_MAX } from './chat.ts';
import { type Env, hubOf } from './env.ts';
import type { Scope } from './hub-types.ts';

/** `Authorization: Bearer` の鍵。なければ undefined */
export const bearerKey = (authorization: string | null | undefined): string | undefined =>
  /^Bearer (.+)$/.exec(authorization ?? '')?.[1];

/** 機械のキー（`Authorization: Bearer`）から機械を決める。失効したキーは null */
export async function machineOf(env: Env, request: Request): Promise<string | null> {
  const key = bearerKey(request.headers.get('Authorization'));
  return key === undefined ? null : hubOf(env).machineOfKey(key);
}

export const unauthorized = (): Response =>
  Response.json({ error: 'unauthorized', message: '端末のキーが無効です' }, { status: 401 });

export const fail = (c: Context, status: 400 | 401 | 403 | 404, error: string, message: string) =>
  c.json({ error, message }, status);
export const invalid = (c: Context, message: string) => fail(c, 400, 'bad_frame', message);

/** 本文の JSON のオブジェクト。ほかの形なら null */
export async function jsonBody(c: Context): Promise<Fields | null> {
  const body: unknown = await c.req.json().catch(() => null);
  return isFields(body) ? body : null;
}

/** 空でない文字列。ほかは null */
export const nonEmpty = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** `max` 文字までの文字列。ほかは null */
export const textOf = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length <= max ? v : null);

/** 100 件までの文字列の並び。ほかは null */
export const stringList = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length <= 100 && v.every((x) => typeof x === 'string') ? (v as string[]) : null;

/** 前後の空白を落とした名前。使えなければ null */
export const nameOf = (v: unknown): string | null => {
  const text = typeof v === 'string' ? v.trim() : '';
  return text === '' || text.length > NAME_MAX ? null : text;
};
export const NAME_ERROR = `名前は 1〜${NAME_MAX} 文字にしてください`;

/** 一覧の絞り込み（`?workspace=…&session=…`） */
export const scopeOf = (c: Context): Scope | null => {
  const workspace = c.req.query('workspace');
  return workspace === undefined ? null : { workspace, session: c.req.query('session') ?? null };
};
