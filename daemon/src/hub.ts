// ハブへの WebSocket：接続・生存確認・間隔を延ばした再接続。HTTP は hub-http.ts。

import { parseServerFrame } from '../../shared/frames.ts';
import {
  CLOSE_REPLACED,
  CLOSE_REVOKED,
  type ClientFrame,
  KEY_PREFIX,
  PING,
  PONG,
  type ServerFrame,
  SUBPROTOCOL,
} from '../../shared/protocol.ts';
import { connectUrl, type ServiceToken } from './config.ts';
import { openWebSocket, type WebSocketClient } from './ws.ts';

const PING_MS = 30_000;
const PONG_TIMEOUT_MS = 90_000;
const BACKOFF_MIN_MS = 1000;
const BACKOFF_MAX_MS = 30_000;

export interface HubHandlers {
  readonly onOpen: () => void;
  readonly onFrame: (frame: ServerFrame) => void;
  readonly onDown: () => void;
  /** 再接続してはいけない閉じ方（置き換え・失効） */
  readonly onFatal: (why: string) => void;
}

export interface HubClient {
  /** 接続していなければ false */
  send(frame: ClientFrame): boolean;
  stop(): void;
}

/** `key` は、つなぐたびに聞く（入れ替えの途中は、次のキーと今のキーを試す） */
export function connectHub(
  hub: string,
  key: () => string,
  access: ServiceToken | null,
  handlers: HubHandlers,
): HubClient {
  let socket: WebSocketClient | null = null;
  let retry: NodeJS.Timeout | undefined;
  let beat: NodeJS.Timeout | undefined;
  let backoff = BACKOFF_MIN_MS;
  let lastPong = 0;
  let stopped = false;
  /** 繋がらない理由の知らせは、繰り返さない */
  let reported = false;

  const drop = (): void => {
    const old = socket;
    if (old === null) return;
    socket = null;
    clearInterval(beat);
    old.close();
    handlers.onDown();
  };

  const reconnectLater = (): void => {
    if (stopped) return;
    clearTimeout(retry);
    retry = setTimeout(open, backoff);
    backoff = Math.min(backoff * 2, BACKOFF_MAX_MS);
  };

  const onText = (data: string): void => {
    if (data === PONG) {
      lastPong = Date.now();
      return;
    }
    const frame = parseServerFrame(data);
    if (frame === null) {
      // 中身（本文）は出さない
      console.error('ハブから読めないフレームが届きました');
      return;
    }
    if (frame.type === 'welcome') {
      backoff = BACKOFF_MIN_MS;
      reported = false;
    }
    handlers.onFrame(frame);
  };

  const onClose = (code: number, reason: string): void => {
    socket = null;
    clearInterval(beat);
    handlers.onDown();
    if (code === CLOSE_REPLACED) {
      stopped = true;
      handlers.onFatal('同じ端末の別の常駐プログラムがハブに接続したので、終了します');
    } else if (code === CLOSE_REVOKED) {
      stopped = true;
      handlers.onFatal('端末のキーが失効しました。管理画面で追加し直して、sympathy login してください');
    } else {
      if (!reported)
        console.error(
          `ハブに接続できません（ハブに届かないか、キーが無効です：${reason || String(code)}）。接続し直します`,
        );
      reported = true;
      reconnectLater();
    }
  };

  const open = (): void => {
    if (stopped) return;
    lastPong = Date.now();
    clearInterval(beat);
    beat = setInterval(() => {
      if (Date.now() - lastPong > PONG_TIMEOUT_MS) {
        console.error('ハブの応えがないので、接続し直します');
        drop();
        reconnectLater();
      } else socket?.send(PING);
    }, PING_MS);
    // close したものからは、何も呼ばれない
    const protocols = [SUBPROTOCOL, `${KEY_PREFIX}${key()}`];
    socket = openWebSocket(connectUrl(hub), protocols, access, {
      onOpen: () => {
        lastPong = Date.now();
        handlers.onOpen();
      },
      onText,
      onClose,
    });
  };

  open();

  return {
    send(frame) {
      // 型の上の undefined を除く（scriptc は string | undefined を書けない）
      const text: string = `${JSON.stringify(frame)}`;
      return socket?.send(text) === true;
    },
    stop() {
      stopped = true;
      clearTimeout(retry);
      drop();
    },
  };
}
