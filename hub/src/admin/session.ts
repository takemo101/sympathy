import type { Context } from 'hono';
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';

const COOKIE = 'sympathy_admin';
const TTL_SECONDS = 12 * 60 * 60;

// `Secure` と `__Host-` は http では保存されないので、手元の wrangler dev では付けない
const isHttps = (c: Context): boolean => new URL(c.req.url).protocol === 'https:';

/** 署名の鍵は管理トークン。トークンを替えると全部切れる */
export async function startSession(c: Context, token: string): Promise<void> {
  await setSignedCookie(c, COOKIE, String(Date.now() + TTL_SECONDS * 1000), token, {
    httpOnly: true,
    sameSite: 'Strict',
    path: '/',
    maxAge: TTL_SECONDS,
    ...(isHttps(c) ? { prefix: 'host', secure: true } : {}),
  });
}

export function endSession(c: Context): void {
  // `__Host-` の Cookie は、`Secure` を付けないと消せない
  deleteCookie(c, COOKIE, { path: '/', ...(isHttps(c) ? { prefix: 'host', secure: true } : {}) });
}

export async function hasSession(c: Context, token: string): Promise<boolean> {
  const expiresAt = isHttps(c)
    ? await getSignedCookie(c, token, COOKIE, 'host')
    : await getSignedCookie(c, token, COOKIE);
  // 期限は署名の中に持つ。ブラウザの Max-Age は信じない
  return typeof expiresAt === 'string' && Number(expiresAt) > Date.now();
}
