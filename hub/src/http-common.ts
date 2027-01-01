// HTTP の口（*-http.ts）で共通の、鍵の取り出し・本文の検査・失敗の形
import type { Context } from 'hono';

/** `Authorization: Bearer` の鍵。なければ undefined */
export const bearerKey = (authorization: string | null | undefined): string | undefined =>
  /^Bearer (.+)$/.exec(authorization ?? '')?.[1];

export const fail = (c: Context, status: 400 | 401 | 403 | 404, error: string, message: string) =>
  c.json({ error, message }, status);
export const invalid = (c: Context, message: string) => fail(c, 400, 'bad_frame', message);

/** 本文の JSON のオブジェクト。ほかの形なら null */
export async function jsonBody(c: Context): Promise<Record<string, unknown> | null> {
  const body: unknown = await c.req.json().catch(() => null);
  return typeof body !== 'object' || body === null || Array.isArray(body) ? null : (body as Record<string, unknown>);
}
