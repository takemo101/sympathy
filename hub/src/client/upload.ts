// 画面からファイルを 1 つ上げる（会話の添付と、共有ファイル）
import { loginExpired } from './dom.ts';

/**
 * `name` で保管する。断られたら理由。ログインの期限が切れていたら、ログイン画面へ移って null。
 * 通信できなければ投げる
 */
export async function uploadFile(file: Blob, name: string): Promise<{ id: string } | { error: string } | null> {
  const response = await fetch(`/admin/files?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    body: file,
    redirect: 'manual',
  });
  if (loginExpired(response)) return null;
  const result = (await response.json()) as { id: string; message: string };
  return response.ok ? { id: result.id } : { error: result.message };
}
