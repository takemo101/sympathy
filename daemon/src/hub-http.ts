// ハブの HTTP の口：ワークスペースの操作と、ファイルの預け入れ・取り寄せ。

import { LIMITS } from '../../shared/protocol.ts';
import type { Config, ServiceToken } from './config.ts';
import { parseJson, textField } from './json.ts';

/** 1 ファイルの送り・取り寄せにかける上限の時間（90MB を約 2.5Mbps で運べる） */
export const FILE_MS = 5 * 60_000;

/** ハブを呼ぶのに要る組。キーは、端末のキーか管理者の鍵 */
export interface HubLogin {
  readonly hub: string;
  readonly key: string;
  readonly access: ServiceToken | null;
}

/** この端末のログイン先。まだなら断る */
export function hubLogin({ hub, key, access }: Config): HubLogin {
  if (hub === null || key === null) throw new Error('先に sympathy login してください');
  return { hub, key, access };
}

/** 機械のキーと、設定があれば Access のサービストークン */
function credentials(key: string, access: ServiceToken | null): Record<string, string> {
  const headers: Record<string, string> = { authorization: `Bearer ${key}` };
  if (access !== null) {
    headers['cf-access-client-id'] = access.id;
    headers['cf-access-client-secret'] = access.secret;
  }
  return headers;
}

/** ハブが断った理由（`{error, message}`）。なければ状態の番号 */
async function refusal(response: Response): Promise<Error> {
  const value = parseJson(await response.text());
  const code = textField(value, 'error');
  const message = textField(value, 'message');
  return new Error(message === '' ? `ハブが断りました（${String(response.status)}）` : `${message}（${code}）`);
}

/** ハブの HTTP の口を呼ぶ（ワークスペースの操作） */
export async function hubJson(
  { hub, key, access }: HubLogin,
  method: string,
  path: string,
  body: Record<string, unknown> | null,
): Promise<unknown> {
  const headers = credentials(key, access);
  headers['content-type'] = 'application/json';
  const response = await fetch(`${hub}${path}`, {
    method,
    headers,
    body: body === null ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(FILE_MS),
  });
  if (!response.ok) throw await refusal(response);
  const answer = parseJson(await response.text());
  // ログイン画面などの HTML を、成功や空の一覧にしない
  if (answer === undefined)
    throw new Error(
      `ハブの応えが JSON ではありません（${String(response.status)}）。sympathy login の URL がハブのものか、Cloudflare Access を使うなら sympathy access-token を保存したかを確かめてください`,
    );
  return answer;
}

/** ファイルを預けて、ID を返す。キーはヘッダーにだけ載せる（docs/protocol.md「ファイル（HTTP）」） */
export async function uploadFile(
  { hub, key, access }: HubLogin,
  project: string,
  name: string,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<string> {
  const headers = credentials(key, access);
  headers['content-type'] = 'application/octet-stream';
  const response = await fetch(
    `${hub}/v1/files?project=${encodeURIComponent(project)}&name=${encodeURIComponent(name)}`,
    {
      method: 'POST',
      headers,
      body: bytes,
      signal: AbortSignal.timeout(FILE_MS),
    },
  );
  if (response.status !== 201) throw await refusal(response);
  const id = textField(parseJson(await response.text()), 'id');
  if (id === '') throw new Error('ハブの応えの形が違います');
  return id;
}

export async function downloadFile({ hub, key, access }: HubLogin, id: string): Promise<Uint8Array> {
  const response = await fetch(`${hub}/v1/files/${encodeURIComponent(id)}`, {
    headers: credentials(key, access),
    signal: AbortSignal.timeout(FILE_MS),
  });
  if (response.status === 404) throw new Error('ハブにありません（削除済みか、保管の期限切れ）');
  if (response.status !== 200) throw await refusal(response);
  // 長さの分かるものは、読み込む前に断る
  if (Number(response.headers.get('content-length') ?? '0') > LIMITS.file) throw new Error('大きすぎます');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > LIMITS.file) throw new Error('大きすぎます');
  return bytes;
}
