// 画面からファイルを 1 つ上げる（会話の添付と、共有ファイル）。上げる口は `POST /admin/files`
import { FILE_SIZE } from '../../../../shared/limit-text.ts';
import { ApiError, request } from './api.ts';

export const TOO_LARGE = `大きすぎます（${FILE_SIZE} まで）`;
export const UPLOAD_FAILED = 'アップロードできませんでした。通信を確かめて、もう一度送ってください';

/** `name` で保管する。ハブが断ったら理由を返し、通信できなければ投げる */
export async function uploadFile(file: Blob, name: string): Promise<{ id: string } | { error: string }> {
  try {
    const response = await request(`/admin/files?name=${encodeURIComponent(name)}`, { method: 'POST', body: file });
    return { id: ((await response.json()) as { id: string }).id };
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
}
