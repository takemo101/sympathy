// 共有ファイル（F31）のエージェントの要求。セッションと送り主は、ここで決める（道具の引数は信じない）。

import type { Fields } from '../../shared/json.ts';
import { isFileName, LIMITS, utf8Length } from '../../shared/protocol.ts';
import { checkAttachment, readAttachment } from './attachments.ts';
import { assertAttachable, deposit } from './daemon-attachments.ts';
import { type SessionApiDeps, sessionApi } from './daemon-session-api.ts';
import type { Turn } from './daemon-turn.ts';
import { hubLogin } from './hub-http.ts';
import { IpcError } from './ipc.ts';
import { field, messageOf, textField } from './json.ts';
import { receiveFiles } from './received-files.ts';
import { baseOf, sharedRef, sourceOf } from './shared-files.ts';

/** 引数の誤りは、400 にする */
function checked<T>(read: () => T): T {
  try {
    return read();
  } catch (e) {
    throw new IpcError(400, messageOf(e));
  }
}

export async function sharedCall(
  deps: SessionApiDeps,
  project: string,
  turn: Turn,
  request: Fields,
  action: string,
): Promise<unknown> {
  const { session, context, api } = sessionApi(deps, project, turn, '共有ファイル');
  if (action === 'list') return api('GET', `/v1/shared?${context}`, null);
  if (action !== 'get' && action !== 'save') throw new IpcError(404, `知らない要求です：${action}`);
  if (action === 'save') assertAttachable(turn);
  const name = textField(request, 'name');
  if (!isFileName(name)) throw new IpcError(400, `共有ファイルの名前にできません：${name}`);
  if (action === 'get') {
    const answer = await api('GET', `/v1/shared/file?name=${encodeURIComponent(name)}&${context}`, null);
    const ref = sharedRef(answer);
    // このメッセージの添付と同じ、エージェントが読める置き場に取り寄せる
    const message = { ...turn.message, files: [ref] };
    const [received] = await receiveFiles(hubLogin(deps.config()), deps.home, project, message);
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
  } else bytes = await readAttachment(turn.root, deps.home, checkAttachment(turn.root, source.path).file);
  const file = await deposit(hubLogin(deps.config()), project, name, bytes);
  return api('POST', '/v1/shared', { session, project, name, file, base });
}
