// 共有ファイル（F31）のエージェントの要求。セッションと送り主は、ここで決める（道具の引数は信じない）。

import type { Fields } from '../../shared/json.ts';
import { isFileName, LIMITS, utf8Length } from '../../shared/protocol.ts';
import { checkAttachment, readAttachment, receiveFiles } from './attachments.ts';
import type { Config } from './config.ts';
import { assertAttachable } from './daemon-attachments.ts';
import type { Turn } from './daemon-turn.ts';
import { hubJson, uploadFile } from './hub.ts';
import { IpcError } from './ipc.ts';
import { field, messageOf, textField } from './json.ts';
import { baseOf, sharedRef, sourceOf } from './shared-files.ts';

export interface SharedDeps {
  readonly home: string;
  readonly config: () => Config;
}

/** 引数の誤りは、400 にする */
function checked<T>(read: () => T): T {
  try {
    return read();
  } catch (e) {
    throw new IpcError(400, messageOf(e));
  }
}

export async function sharedCall(
  { home, config }: SharedDeps,
  project: string,
  turn: Turn,
  request: Fields,
  action: string,
): Promise<unknown> {
  const session = turn.message.session;
  if (session === null) throw new IpcError(409, '共有ファイルは、ワークスペースのセッションの中でだけ使えます');
  const context = `session=${encodeURIComponent(session)}&project=${encodeURIComponent(project)}`;
  const api = async (method: string, path: string, body: Record<string, unknown> | null): Promise<unknown> => {
    try {
      const { hub, key, access } = config();
      return await hubJson(hub ?? '', key ?? '', access, method, path, body);
    } catch (e) {
      throw new IpcError(502, messageOf(e));
    }
  };
  if (action === 'list') return api('GET', `/v1/shared?${context}`, null);
  if (action !== 'get' && action !== 'save') throw new IpcError(404, `知らない要求です：${action}`);
  if (action === 'save') assertAttachable(turn);
  const name = textField(request, 'name');
  if (!isFileName(name)) throw new IpcError(400, `共有ファイルの名前にできません：${name}`);
  const { hub, key, access } = config();
  if (action === 'get') {
    const answer = await api('GET', `/v1/shared/file?name=${encodeURIComponent(name)}&${context}`, null);
    const ref = sharedRef(answer);
    // このメッセージの添付と同じ、エージェントが読める置き場に取り寄せる
    const message = { ...turn.message, files: [ref] };
    const [received] = await receiveFiles(hub ?? '', key ?? '', access, home, project, message);
    if (received === undefined || received.path === null)
      throw new IpcError(502, `取り寄せられません（${name}）：${received?.why ?? ''}`);
    return { path: received.path, version: ref.version };
  }
  const base = checked(() => baseOf(field(request, 'base')));
  const source = checked(() => sourceOf(request));
  let bytes: Uint8Array<ArrayBuffer>;
  if (source.path === null) {
    if (utf8Length(source.content) > LIMITS.file) throw new IpcError(413, '中身が大きすぎます');
    bytes = new TextEncoder().encode(source.content);
  } else bytes = await readAttachment(turn.root, home, checkAttachment(turn.root, source.path).file);
  let file: string;
  try {
    file = await uploadFile(hub ?? '', key ?? '', access, project, name, bytes);
  } catch (e) {
    throw new IpcError(502, `ファイルをハブに預けられません（${name}）：${messageOf(e)}`);
  }
  return api('POST', '/v1/shared', { session, project, name, file, base });
}
