// 常駐プログラム：ハブとの配達、プロジェクトごとの 1 件ずつの処理、CLI と `sympathy mcp` への応え。
// ここは組み立てと、設定・ハブとの接続だけを持つ。状態の持ち主は daemon-*.ts。

import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { ClientFrame, ProjectInfo, ServerFrame } from '../../shared/protocol.ts';
import { killAllAgents } from './acp/connection.ts';
import { pruneInbox } from './attachments.ts';
import { type Config, findProject, loadConfig } from './config.ts';
import { createUploads } from './daemon-attachments.ts';
import { createDeliveries, type Deliveries } from './daemon-delivery.ts';
import { createRoutes } from './daemon-ipc.ts';
import { createHubRequests } from './daemon-requests.ts';
import { createKeyRotation } from './daemon-rotation.ts';
import { createSessions, sameProject } from './daemon-sessions.ts';
import { createTurns } from './daemon-turn.ts';
import { ensureHome, socketPath, VERSION } from './files.ts';
import { connectHub, type HubClient } from './hub.ts';
import { IpcError, serveIpc } from './ipc.ts';
import { messageOf } from './json.ts';

const PRUNE_MS = 60 * 60 * 1000;

export async function runDaemon(): Promise<void> {
  const home = ensureHome();
  const socket = socketPath(home);
  let config: Config = loadConfig(home);
  if (config.hub === null || config.key === null) throw new Error('先に sympathy login <ハブのURL> をしてください');

  let client: HubClient | null = null;
  let welcomed = false;
  let machine = '';

  const currentConfig = (): Config => config;
  const connected = (): boolean => welcomed;
  const machineName = (): string => machine;
  const sendHub = (frame: ClientFrame): boolean => client?.send(frame) === true;

  const sessions = createSessions({ home, socket, config: currentConfig, welcomed: connected, sendHub });
  const requests = createHubRequests({ home, connected, machine: machineName, sendHub });
  // 配達と実行は互いを呼ぶので、呼ぶときに引く
  let deliveries: Deliveries;
  const turns = createTurns({
    home,
    config: currentConfig,
    sessions,
    markStarted: (id) => deliveries.markStarted(id),
    noteActivity: (name, activity) => deliveries.noteActivity(name, activity),
  });
  deliveries = createDeliveries({
    home,
    config: currentConfig,
    welcomed: connected,
    sendHub,
    sessions,
    run: turns.run,
    abort: turns.abort,
    acceptReply: requests.acceptReply,
  });
  const uploads = createUploads({ home, config: currentConfig, currentTurn: turns.current });
  const rotation = createKeyRotation({
    home,
    config: currentConfig,
    adopt: (keys) => {
      config = { ...config, ...keys };
    },
    connected,
    sendHub,
  });

  const register = (): void => {
    const projects: ProjectInfo[] = config.projects.map((p) => ({
      name: p.name,
      agent: p.agent,
      access: p.access,
      description: p.description,
    }));
    sendHub({ type: 'register', version: VERSION, projects, active: deliveries.active() });
  };

  const onFrame = (frame: ServerFrame): void => {
    if (frame.type === 'welcome') {
      welcomed = true;
      machine = frame.machine;
      deliveries.resetStatus();
      deliveries.report();
      // register のたびに、ハブは選択肢を忘れる
      for (const project of config.projects) sessions.sendOptions(project);
      void sessions.probe();
      rotation.accepted();
      rotation.schedule(frame.rotateDays);
    } else if (frame.type === 'policy') rotation.schedule(frame.rotateDays);
    else if (frame.type === 'rotated') {
      // 次のキーでつなぎ直すと、ハブは前のキーを無効にする
      client?.stop();
      welcomed = false;
      connect();
    } else if (frame.type === 'deliver') deliveries.deliver(frame);
    else if (frame.type === 'done-ok') deliveries.acknowledge(frame.id);
    else if (frame.type === 'cancel') deliveries.cancel(frame.id);
    else requests.answer(frame);
  };

  const reload = (): void => {
    const next = loadConfig(home);
    if (next.hub === null || next.key === null) throw new IpcError(409, '設定にハブとキーがありません');
    const reconnect =
      next.hub !== config.hub ||
      next.key !== config.key ||
      next.access?.id !== config.access?.id ||
      next.access?.secret !== config.access?.secret;
    if (next.claudeToken !== config.claudeToken) {
      // トークンは起こすときに渡すので、claude は起こし直す（処理中のものは、次から）
      for (const name of deliveries.names()) sessions.retire(name, 'claude', deliveries.busy(name));
    }
    for (const name of deliveries.names()) {
      const project = next.projects.find((p) => p.name === name);
      if (project === undefined) deliveries.drop(name, 'このプロジェクトは登録から消えました');
      const before = findProject(config, name);
      if (project !== undefined && before !== null && sameProject(before, project)) continue;
      // 許した範囲の違うエージェントを、動かし続けない
      turns.abort(name, '登録が変わったので中止しました');
      if (!deliveries.busy(name)) sessions.close(name);
    }
    config = next;
    deliveries.resetStatus();
    if (reconnect) {
      client?.stop();
      connect();
    } else {
      register();
      deliveries.report();
    }
  };

  const handle = createRoutes({
    home,
    config: currentConfig,
    connected,
    machine: machineName,
    reload,
    sessions,
    turns,
    deliveries,
    requests,
    uploads,
  });

  // 前の常駐が写し取りの途中で止まると残る
  rmSync(join(home, 'outbox'), { recursive: true, force: true });
  const prune = (): void => {
    try {
      pruneInbox(home, Date.now());
    } catch (e) {
      console.error(`古い受け取りを消せません：${messageOf(e)}`);
    }
  };

  const server = await serveIpc(socket, handle);
  prune();
  setInterval(prune, PRUNE_MS);

  const shutdown = (code: number): void => {
    client?.stop();
    for (const name of deliveries.names()) sessions.close(name);
    server.close();
    // 残ったエージェントは exit で止める
    process.exit(code);
  };

  function connect(): void {
    rotation.reconnecting();
    client = connectHub(config.hub ?? '', rotation.offerKey, config.access, {
      onOpen: () => {
        register();
        deliveries.resend();
      },
      onFrame,
      onDown: () => {
        welcomed = false;
        requests.disconnected();
      },
      onFatal: (why) => {
        console.error(why);
        // 起こし直しても直らない（失効・別の常駐が接続した）。0 で終えて、launchd に起こし直させない
        shutdown(0);
      },
    });
  }

  process.on('exit', () => killAllAgents());
  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));
  process.on('SIGHUP', () => shutdown(0));
  connect();
  console.log(`sympathy daemon ${VERSION}：${config.hub ?? ''} につなぎます`);
}
