// 画面からファイルを 1 つ上げる（会話の添付と、共有ファイル）
import { FILE_SIZE } from '../../../shared/limit-text.ts';
import { adminFetch } from './admin-fetch.ts';

export const TOO_LARGE = `大きすぎます（${FILE_SIZE} まで）`;
export const UPLOAD_FAILED = 'アップロードできませんでした。通信を確かめて、もう一度送ってください';

/**
 * `name` で保管する。断られたら理由。ログインの期限が切れていたら、ログイン画面へ移って null。
 * 通信できなければ投げる
 */
export async function uploadFile(file: Blob, name: string): Promise<{ id: string } | { error: string } | null> {
  const response = await adminFetch(`/admin/files?name=${encodeURIComponent(name)}`, { method: 'POST', body: file });
  if (response === null) return null;
  const result = (await response.json()) as { id: string; message: string };
  return response.ok ? { id: result.id } : { error: result.message };
}
