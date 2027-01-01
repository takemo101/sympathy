// UNIX ソケットの要求の振り分け：先に合言葉で CLI かエージェントかを決め、それぞれの道だけを通す。

import { CLI_PROJECT } from '../../shared/protocol.ts';
import type { Config } from './config.ts';
import { artifactCall } from './daemon-artifacts.ts';
import { assertAttachable, filePaths, type Uploads } from './daemon-attachments.ts';
import type { Deliveries } from './daemon-delivery.ts';
import type { HubRequests } from './daemon-requests.ts';
import type { Sessions } from './daemon-sessions.ts';
import { sharedCall } from './daemon-shared.ts';
import type { Turns } from './daemon-turn.ts';
import { IpcError, type IpcRequest } from './ipc.ts';
import { textField } from './json.ts';

export interface RoutesDeps {
  readonly home: string;
  readonly config: () => Config;
  readonly connected: () => boolean;
  readonly machine: () => string;
  readonly reload: () => void;
  readonly sessions: Sessions;
  readonly turns: Turns;
  readonly deliveries: Deliveries;
  readonly requests: HubRequests;
  readonly uploads: Uploads;
}

export function createRoutes(deps: RoutesDeps): (call: IpcRequest) => Promise<unknown> {
  const { config, sessions, turns, deliveries, requests, uploads } = deps;

  const asCli = async (call: IpcRequest): Promise<unknown> => {
    const route = `${call.method} ${call.path}`;
    if (route === 'GET /status')
      return {
        connected: deps.connected(),
        machine: deps.machine(),
        hub: config().hub,
        projects: config().projects.map((p) => {
          const state = deliveries.state(p.name);
          return {
            name: p.name,
            agent: p.agent,
            access: p.access,
            running: state.running,
            queued: state.queued,
            error: state.error,
          };
        }),
      };
    if (route === 'POST /reload') {
      deps.reload();
      return {};
    }
    if (route === 'GET /peers') return requests.peers();
    if (route === 'POST /send') {
      const waitMs = call.body.waitMs;
      const wait = typeof waitMs === 'number' && waitMs > 0 ? waitMs : 0;
      // 投稿先のセッションを指定できるのは、この端末の CLI だけ
      const session = textField(call.body, 'session') || null;
      return requests.send(CLI_PROJECT, call.body, null, wait, uploads.attachFrom(call.body), session);
    }
    // 受信箱の結果に添えるファイル（F26）
    if (route === 'POST /upload') {
      const attach = uploads.attachFrom(call.body);
      return { files: attach === null ? [] : await attach() };
    }
    if (route === 'POST /reply') return requests.takeReply(textField(call.body, 'id'));
    throw new IpcError(404, `知らない要求です：${route}`);
  };

  /** `sympathy mcp` の要求。送り主と cause は、ここで決める（道具の引数は信じない） */
  const asAgent = async (name: string, call: IpcRequest): Promise<unknown> => {
    const turn = turns.current(name);
    if (turn === null) throw new IpcError(409, '道具は、依頼や返信を処理しているときだけ使えます');
    const route = `${call.method} ${call.path}`;
    if (route === 'GET /agent/peers') return requests.peers();
    if (route === 'POST /agent/send') {
      const paths = filePaths(call.body.files);
      if (paths.length > 0) assertAttachable(turn);
      const attach = (): Promise<string[]> => uploads.upload(name, turn.root, paths);
      return requests.send(name, call.body, turn.message.id, 0, attach, null);
    }
    if (route === 'POST /agent/attach') return uploads.attachToReply(name, turn, call.body);
    const action = /^POST \/agent\/artifacts\/([a-z]+)$/.exec(route)?.[1];
    if (action !== undefined) return artifactCall({ home: deps.home, config }, name, turn, call.body, action);
    const shared = /^POST \/agent\/shared\/([a-z]+)$/.exec(route)?.[1];
    if (shared !== undefined) return sharedCall({ home: deps.home, config }, name, turn, call.body, shared);
    throw new IpcError(404, `知らない要求です：${route}`);
  };

  return async (call) => {
    if (call.token !== '') {
      if (call.token === config().token) return asCli(call);
      const name = sessions.ownerOf(call.token);
      if (name !== null) return asAgent(name, call);
    }
    throw new IpcError(401, '合言葉が違います');
  };
}
