// 端末の接続口（`/v1`）を Cloudflare Access のサービストークンでも守るときの、署名の検証（F18）。
// Access が通した要求には `Cf-Access-Jwt-Assertion` が付く。設定の漏れや別の URL で素通りした要求を断る
import type { Env } from './env.ts';

interface Jwk extends JsonWebKey {
  readonly kid?: string;
}

const CACHE_MS = 60 * 60 * 1000;
/** 署名の公開鍵。休止で消えたら取り直す */
let cached: { url: string; at: number; keys: Map<string, CryptoKey> } | null = null;

const decode = (part: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(part.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

const json = (part: string): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(decode(part)));
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

async function fetchKeys(url: string): Promise<Map<string, CryptoKey>> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Access の公開鍵を取れません（${response.status}）`);
  const { keys } = await response.json<{ keys: Jwk[] }>();
  const out = new Map<string, CryptoKey>();
  for (const key of keys) {
    if (key.kid === undefined) continue;
    const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    out.set(key.kid, await crypto.subtle.importKey('jwk', key, algorithm, false, ['verify']));
  }
  return out;
}

async function publicKey(url: string, kid: string): Promise<CryptoKey | null> {
  const now = Date.now();
  // 知らない鍵は、取り替えられた後かもしれない
  if (cached === null || cached.url !== url || now - cached.at > CACHE_MS || !cached.keys.has(kid)) {
    cached = { url, at: now, keys: await fetchKeys(url) };
  }
  return cached.keys.get(kid) ?? null;
}

/** このアプリ（`aud`）向けに、自分のチームが署名した、期限内のトークンなら、その中身 */
async function verified(token: string, team: string, audience: string): Promise<Record<string, unknown> | null> {
  const [head = '', body = '', signature = '', extra] = token.split('.');
  if (extra !== undefined) return null;
  const header = json(head);
  const claims = json(body);
  if (header === null || claims === null || header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
  const { iss, aud, exp } = claims;
  if (iss !== team || typeof exp !== 'number' || exp * 1000 <= Date.now()) return null;
  if (!(Array.isArray(aud) ? aud.includes(audience) : aud === audience)) return null;
  const key = await publicKey(`${team}/cdn-cgi/access/certs`, header.kid);
  if (key === null) return null;
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    decode(signature),
    new TextEncoder().encode(`${head}.${body}`),
  );
  return ok ? claims : null;
}

export const accessRequired = (env: Env): boolean => Boolean(env.ACCESS_AUD);

/** `/v1` を通してよいか。設定がなければ通す。片方だけの設定は、誤りなので通さない */
export async function passesAccess(env: Env, request: Request): Promise<boolean> {
  if (!accessRequired(env)) return true;
  const { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: audience } = env;
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!team || !audience || token === null) return false;
  return (await verified(token, team, audience)) !== null;
}

/** 招待した人も使うハブか（人ごとのログイン）。どれか 1 つでも設定があれば、こちら */
export const multiUser = (env: Env): boolean => Boolean(env.ACCESS_USER_AUD) || Boolean(env.ADMIN_EMAIL);

/** 画面を開いた人のメールアドレス（小文字）。確かめられなければ null */
export async function loginEmail(env: Env, request: Request): Promise<string | null> {
  const { ACCESS_TEAM_DOMAIN: team, ACCESS_USER_AUD: audience } = env;
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!team || !audience || !env.ADMIN_EMAIL || token === null) return null;
  const email = (await verified(token, team, audience))?.email;
  return typeof email === 'string' && email !== '' ? email.toLowerCase() : null;
}
