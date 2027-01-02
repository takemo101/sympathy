// 常駐の WebSocket の受け付けと、接続の状態。状態は接続そのものに持たせる（休止でメモリが消える）
import { CLOSE_REPLACED, KEY_PREFIX, type ServerFrame, SUBPROTOCOL } from '../../shared/protocol.ts';
import type { LinkState } from './hub-types.ts';
import { sha256Hex } from './secret.ts';
import type { MachineStore } from './store-machines.ts';
import type { MachineRow } from './store-types.ts';

/** 接続ごとの状態。休止でメモリが消えるので、WebSocket に持たせる */
export interface Attachment {
  readonly machine: string;
  /** `ready` だけに配る。`closed` は閉じ始めていて、後から届いたフレームを捨てる */
  readonly state: 'new' | 'ready' | 'closed';
}

/** 常駐は 30 秒ごとに ping を送る。これより応答がなければ「応答なし」 */
const STALE_MS = 90_000;

export const attachmentOf = (ws: WebSocket): Attachment => ws.deserializeAttachment() as Attachment;

function offeredKey(headers: Headers): string | null {
  const offered = (headers.get('Sec-WebSocket-Protocol') ?? '').split(',').map((p) => p.trim());
  const key = offered.find((p) => p.startsWith(KEY_PREFIX));
  return offered.includes(SUBPROTOCOL) && key !== undefined ? key.slice(KEY_PREFIX.length) : null;
}

export function emit(ws: WebSocket, frame: ServerFrame): void {
  ws.send(JSON.stringify(frame));
}

export function drop(ws: WebSocket, code: number, reason: string): void {
  ws.serializeAttachment({ ...attachmentOf(ws), state: 'closed' } satisfies Attachment);
  ws.close(code, reason);
}

interface Deps {
  readonly ctx: DurableObjectState;
  readonly machineStore: MachineStore;
}

export class HubConnections {
  private readonly ctx: DurableObjectState;
  private readonly machineStore: MachineStore;

  constructor(deps: Deps) {
    this.ctx = deps.ctx;
    this.machineStore = deps.machineStore;
  }

  /** 常駐プログラムの接続。キーが無効なら upgrade しない */
  async accept(request: Request): Promise<Response> {
    const key = offeredKey(request.headers);
    const now = Date.now();
    let machine = key === null ? null : await this.machineOfKey(key);
    if (machine === null && key !== null) {
      // 常駐が入れ替えたキー。ここで初めて、前のキーを無効にする
      machine = this.machineStore.promoteKey(await sha256Hex(key), now);
      if (machine !== null) this.machineStore.recordEvent(machine, 'rotated', now);
    }
    if (machine === null) return new Response('端末のキーが無効です', { status: 401 });

    const replaced = this.sockets(machine);
    for (const old of replaced) drop(old, CLOSE_REPLACED, 'replaced');
    if (replaced.length > 0) this.machineStore.recordEvent(machine, 'replaced', now);
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [machine]);
    server.serializeAttachment({ machine, state: 'new' } satisfies Attachment);
    this.machineStore.markConnected(machine, now);
    this.machineStore.recordEvent(machine, 'connected', now);
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { 'Sec-WebSocket-Protocol': SUBPROTOCOL },
    });
  }

  /** キーが無効か、失効していれば null */
  async machineOfKey(key: string): Promise<string | null> {
    return this.machineStore.machineByKeyHash(await sha256Hex(key));
  }

  /** ハブが閉じた接続（置き換え・失効）は、閉じるときに記録している */
  disconnected(ws: WebSocket): void {
    const { machine, state } = attachmentOf(ws);
    if (state === 'closed') return;
    ws.serializeAttachment({ machine, state: 'closed' } satisfies Attachment);
    // 次の接続がもうあれば、この機械は切れていない
    if (this.sockets(machine).some((other) => other !== ws)) return;
    const now = Date.now();
    this.machineStore.markDisconnected(machine, now, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? null);
    this.machineStore.recordEvent(machine, 'disconnected', now);
  }

  linkOf(m: MachineRow, now: number): { link: LinkState; lastSeenAt: number | null } {
    const ws = this.readySocket(m.name);
    if (ws === undefined) return { link: 'offline', lastSeenAt: m.lastSeenAt };
    // ping の自動応答の時刻なので、休止を解かずに分かる
    const lastSeenAt = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? m.connectedAt;
    return { link: now - (lastSeenAt ?? now) > STALE_MS ? 'stale' : 'online', lastSeenAt };
  }

  /** 接続していない宛先には、次の register で `active` を見て送る */
  cancel(machine: string, id: string): void {
    const ws = this.readySocket(machine);
    if (ws !== undefined) emit(ws, { type: 'cancel', id });
  }

  /** いま配れる端末 */
  readyMachines(): Set<string> {
    const ready = this.sockets()
      .map(attachmentOf)
      .filter((a) => a.state === 'ready');
    return new Set(ready.map((a) => a.machine));
  }

  readySocket(machine: string): WebSocket | undefined {
    return this.sockets(machine).find((ws) => attachmentOf(ws).state === 'ready');
  }

  sockets(machine?: string): WebSocket[] {
    return this.ctx
      .getWebSockets(machine)
      .filter((ws) => ws.readyState === WebSocket.OPEN && attachmentOf(ws).state !== 'closed');
  }
}
