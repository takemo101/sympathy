// 共有アーティファクト（F21）のエージェントの要求。セッションと送り主は、ここで決める（道具の引数は信じない）。

import type { Fields } from '../../shared/json.ts';
import { LIMITS } from '../../shared/protocol.ts';
import { checkAttachment, readAttachment } from './attachments.ts';
import { assertAttachable } from './daemon-attachments.ts';
import { type SessionApiDeps, sessionApi } from './daemon-session-api.ts';
import type { Turn } from './daemon-turn.ts';
import { applyEdits } from './edits.ts';
import { IpcError } from './ipc.ts';
import { field, messageOf, textField } from './json.ts';

export async function artifactCall(
  deps: SessionApiDeps,
  project: string,
  turn: Turn,
  request: Fields,
  action: string,
): Promise<unknown> {
  const { session, context, api } = sessionApi(deps, project, turn, 'アーティファクト');
  if (action === 'list') return api('GET', `/v1/artifacts?${context}`, null);
  const id = textField(request, 'id');
  if (action === 'publish') {
    assertAttachable(turn);
    const { file } = checkAttachment(turn.root, textField(request, 'path'));
    const bytes = await readAttachment(turn.root, deps.home, file);
    if (bytes.length > LIMITS.artifact) throw new IpcError(413, 'HTML は 1MB までです');
    const html = Buffer.from(bytes).toString('utf8');
    return api('POST', '/v1/artifacts', { session, project, id, name: textField(request, 'name'), html });
  }
  if (id === '') throw new IpcError(400, 'id がありません');
  const path = `/v1/artifacts/${encodeURIComponent(id)}`;
  if (action === 'read') return api('GET', `${path}?${context}`, null);
  if (action === 'errors') return api('GET', `${path}/errors?${context}`, null);
  if (action === 'edit') {
    assertAttachable(turn);
    const source = await api('GET', `${path}?${context}`, null);
    let html: string;
    try {
      html = applyEdits(textField(source, 'html'), field(request, 'edits'));
    } catch (e) {
      throw new IpcError(400, messageOf(e));
    }
    const version = field(source, 'version');
    return api('POST', '/v1/artifacts', { session, project, id, name: '', html, base: version });
  }
  if (action === 'state') return api('GET', `${path}/state?${context}`, null);
  if (action === 'db') return api('POST', `${path}/db`, { session, project, request: textField(request, 'request') });
  if (action !== 'set') throw new IpcError(404, `知らない要求です：${action}`);
  const value = field(request, 'value');
  return api('POST', `${path}/state`, {
    session,
    project,
    key: textField(request, 'key'),
    value: typeof value === 'string' ? value : null,
  });
}
