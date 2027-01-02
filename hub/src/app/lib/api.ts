// 画面の値の口（`/admin/api`）と、橋渡しの口への要求。ログインの期限切れと、断られた理由の読み取りは、ここだけで扱う
import type { Done } from '../../api/result.ts';

export const EXPIRED = 'ログインの期限が切れました';

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : '失敗しました');

/** 期限が切れていたら、ログイン画面へ移る（Access の期限切れは、移動が返ることで気付く） */
export async function request(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, { cache: 'no-store', ...init, redirect: 'manual' });
  if (response.type === 'opaqueredirect' || response.status === 401) {
    location.assign('/admin/login');
    throw new ApiError(401, EXPIRED);
  }
  if (response.ok) return response;
  const answer = (await response.json().catch(() => null)) as { error?: string; message?: string } | null;
  throw new ApiError(response.status, answer?.error ?? answer?.message ?? '失敗しました');
}

export const get = async <T>(url: string): Promise<T> => (await request(url)).json() as Promise<T>;

/** 操作。本文はフォームと同じ形で送る */
export async function post<T extends Done = Done>(
  url: string,
  body: FormData | URLSearchParams | Record<string, string> = {},
): Promise<T> {
  const data = body instanceof FormData || body instanceof URLSearchParams ? body : new URLSearchParams(body);
  return (await request(url, { method: 'POST', body: data })).json() as Promise<T>;
}

/** 橋渡しの口（アーティファクト）は JSON を受ける */
export const postJson = (body: string): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body,
});
