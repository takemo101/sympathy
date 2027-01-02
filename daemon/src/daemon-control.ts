// 動いている常駐の様子を聞く（起こし直し・更新・診断の前に使う）。

import { daemonCall } from './cli-client.ts';
import { socketPath } from './files.ts';
import { ipcAlive } from './ipc.ts';
import { field, listField, textField } from './json.ts';
import { visible } from './lines.ts';

export interface DaemonState {
  readonly connected: boolean;
  readonly machine: string;
  /** 版を返さない古い常駐は空 */
  readonly version: string;
  /** 処理中の依頼があるプロジェクト */
  readonly busy: string[];
}

/** 動いていなければ null */
export async function daemonState(home: string): Promise<DaemonState | null> {
  if (!(await ipcAlive(socketPath(home)))) return null;
  const status = await daemonCall(home)('GET', '/status', {});
  return {
    connected: field(status, 'connected') === true,
    machine: textField(status, 'machine'),
    version: textField(status, 'version'),
    busy: listField(status, 'projects')
      .filter((p) => textField(p, 'running') !== '')
      .map((p) => visible(textField(p, 'name'))),
  };
}

const START_MS = 10_000;

/** 起こした常駐が応えるまで待つ。応えなければ投げる */
export async function waitDaemon(home: string): Promise<void> {
  const deadline = Date.now() + START_MS;
  for (;;) {
    const pause = Promise.withResolvers<void>();
    setTimeout(pause.resolve, 300);
    await pause.promise;
    if (await ipcAlive(socketPath(home))) return;
    if (Date.now() >= deadline) throw new Error(`常駐が応えません。${home}/daemon.log を見てください`);
  }
}
