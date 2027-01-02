// エージェントの要求のうち、ワークスペースのセッションのもの（アーティファクト・共有ファイル）が使うハブの口。

import type { Config } from './config.ts';
import type { Turn } from './daemon-turn.ts';
import { hubJson, hubLogin } from './hub-http.ts';
import { IpcError } from './ipc.ts';
import { messageOf } from './json.ts';

export interface SessionApiDeps {
  readonly home: string;
  readonly config: () => Config;
}

/** 引数の誤りは、400 にする */
export function checked<T>(read: () => T): T {
  try {
    return read();
  } catch (e) {
    throw new IpcError(400, messageOf(e));
  }
}

/** `label` は、断るときの文に出す道具の名前 */
export function sessionApi({ config }: SessionApiDeps, project: string, turn: Turn, label: string) {
  const session = turn.message.session;
  if (session === null) throw new IpcError(409, `${label}は、ワークスペースのセッションの中でだけ使えます`);
  const context = `session=${encodeURIComponent(session)}&project=${encodeURIComponent(project)}`;
  const api = async (method: string, path: string, body: Record<string, unknown> | null): Promise<unknown> => {
    try {
      return await hubJson(hubLogin(config()), method, path, body);
    } catch (e) {
      throw new IpcError(502, messageOf(e));
    }
  };
  return { session, context, api };
}
