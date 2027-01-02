// 管理画面への要求。ログインの期限切れと、断られた理由の読み取りは、ここだけで扱う

export const EXPIRED = 'ログインの期限が切れました';
const FAILED = '失敗しました';

export const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : FAILED);

/**
 * ログインの期限が切れていたら、ログイン画面へ移って null。通信できなければ投げる。
 * 期限切れは、ログイン画面への移動が返ることで気付く（`redirect: 'manual'`）
 */
export async function adminFetch(url: string, init?: RequestInit): Promise<Response | null> {
  const response = await fetch(url, { ...init, redirect: 'manual' });
  if (response.type !== 'opaqueredirect') return response;
  // モーダルの枠の中では、画面ごと移る（ログインの画面は、枠に入らない）
  (window.top === null || window.top === window ? location : window.top.location).assign('/admin/login');
  return null;
}

/** 期限切れと、断られた理由は、投げる */
export async function adminRequest(url: string, init?: RequestInit): Promise<Response> {
  const response = await adminFetch(url, init);
  if (response === null) throw new Error(EXPIRED);
  if (response.ok) return response;
  const answer = (await response.json()) as { message?: string } | null;
  throw new Error(answer?.message ?? FAILED);
}

export const postJson = (body: string): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body,
});
