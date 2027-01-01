// CLI と手元の MCP が、常駐（IPC）とハブ（HTTP）を呼ぶ口。合言葉と鍵は config.json から読むので、
// 制限の中のエージェントは使えない。

import { loadConfig } from './config.ts';
import { ensureHome, socketPath } from './files.ts';
import { hubJson } from './hub.ts';
import { IpcUnavailable, ipcAlive, ipcCall } from './ipc.ts';
import { field } from './json.ts';

const POLL_MS = 300;

export type Call = (method: string, path: string, body: Record<string, unknown>) => Promise<unknown>;

/** 常駐への要求の口。常駐がいなければ理由を言う */
export function daemonCall(): Call {
  const home = ensureHome();
  const socket = socketPath(home);
  const token = loadConfig(home).token;
  return async (method, path, body) => {
    try {
      const files = Array.isArray(body.files) ? body.files.length : 0;
      return await ipcCall(socket, { method, path, token, body }, files);
    } catch (e) {
      if (e instanceof IpcUnavailable)
        throw new Error('常駐プログラムが動いていません。sympathy daemon を起こしてください');
      throw e;
    }
  };
}

/** 常駐中なら、設定を読み直させる */
export async function reloadDaemon(home: string): Promise<void> {
  if (await ipcAlive(socketPath(home))) await daemonCall()('POST', '/reload', {});
}

/** 常駐が受け取った返信。`deadline` まで待って、来なければ null */
export async function waitReply(call: Call, id: string, deadline: number): Promise<unknown> {
  for (;;) {
    const reply = field(await call('POST', '/reply', { id }), 'reply');
    if (reply !== null && reply !== undefined) return reply;
    if (Date.now() >= deadline) return null;
    const pause = Promise.withResolvers<void>();
    setTimeout(pause.resolve, POLL_MS);
    await pause.promise;
  }
}

export type HubRequest = (method: string, path: string, body: Record<string, unknown> | null) => Promise<unknown>;

/** ハブの HTTP の口を呼ぶ。キーは設定にあるので、制限の中のエージェントは使えない */
export async function hubRequest(method: string, path: string, body: Record<string, unknown> | null): Promise<unknown> {
  const config = loadConfig(ensureHome());
  if (config.hub === null || config.key === null) throw new Error('先に sympathy login してください');
  return hubJson(config.hub, config.key, config.access, method, path, body);
}
