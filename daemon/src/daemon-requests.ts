// ハブへの要求と応えの対応づけ：`ref` を待つ send・peers と、`@cli` の send が待つ返信の受け口。

import { randomBytes } from 'node:crypto';
import type { Fields } from '../../shared/json.ts';
import {
  type ClientFrame,
  LIMITS,
  type Message,
  parseAddress,
  type ServerFrame,
  utf8Length,
} from '../../shared/protocol.ts';
import { IpcError } from './ipc.ts';
import { textField } from './json.ts';
import { record } from './store.ts';

const HUB_ANSWER_MS = 30_000;

interface Asked {
  readonly resolve: (frame: ServerFrame) => void;
  readonly reject: (e: IpcError) => void;
  /** 返信を待つ send */
  readonly waitMs: number;
}

interface Waiting {
  reply: Message | null;
}

export interface HubRequests {
  peers(): Promise<unknown>;
  /** `body` は IPC の要求。`attach` は宛先と本文が通ってから呼ぶ */
  send(
    from: string,
    body: Fields,
    cause: string | null,
    waitMs: number,
    attach: (() => Promise<string[]>) | null,
    session: string | null,
  ): Promise<unknown>;
  /** ハブの sent・peers・error を、待っている要求に渡す */
  answer(frame: ServerFrame): void;
  /** 接続が切れたら、待っている要求を断る */
  disconnected(): void;
  /** `@cli` 宛ての返信を受け口に入れる（なければ捨てる） */
  acceptReply(message: Message): void;
  /** 受け口の返信。まだ無ければ `{reply: null}`、渡したら受け口は消す */
  takeReply(id: string): unknown;
}

export interface HubRequestsDeps {
  readonly home: string;
  readonly connected: () => boolean;
  /** ハブが付けた、この端末の名前 */
  readonly machine: () => string;
  readonly sendHub: (frame: ClientFrame) => boolean;
}

export function createHubRequests({ home, connected, machine, sendHub }: HubRequestsDeps): HubRequests {
  const asked = new Map<string, Asked>();
  const waits = new Map<string, Waiting>();

  /** ハブに要求して、`ref` の合う応えを待つ */
  const ask = (ref: string, frame: ClientFrame, waitMs: number): Promise<ServerFrame> => {
    if (!connected() || !sendHub(frame))
      return Promise.reject(new IpcError(503, 'ハブに接続していません。sympathy status で確かめてください'));
    const { promise, resolve, reject } = Promise.withResolvers<ServerFrame>();
    const timer = setTimeout(() => {
      if (asked.delete(ref)) reject(new IpcError(504, 'ハブが応えません（送れたかは分かりません）'));
    }, HUB_ANSWER_MS);
    asked.set(ref, {
      resolve: (answer) => {
        clearTimeout(timer);
        resolve(answer);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
      waitMs,
    });
    return promise;
  };

  return {
    async peers() {
      const ref = randomBytes(12).toString('hex');
      const answer = await ask(ref, { type: 'peers', ref }, 0);
      return { peers: answer.type === 'peers' ? answer.peers : [] };
    },
    async send(from, request, cause, waitMs, attach, session) {
      const to = textField(request, 'to');
      const body = textField(request, 'body');
      if (parseAddress(to) === null) throw new IpcError(400, `宛先は <端末>/<プロジェクト> の形にしてください：${to}`);
      if (body === '') throw new IpcError(400, '本文が空です');
      if (utf8Length(body) > LIMITS.body) throw new IpcError(413, '本文は 16KB までです（too_large）');
      // 宛先・本文で断るものは、ファイルを預ける前に断る
      const files = attach === null ? [] : await attach();
      const ref = randomBytes(12).toString('hex');
      const later = request.later === true;
      const answer = await ask(ref, { type: 'send', ref, from, to, body, cause, files, session, later }, waitMs);
      const id = answer.type === 'sent' ? answer.id : '';
      record(home, { event: 'send', id, kind: 'request', from: `${machine()}/${from}`, to, ok: true });
      return { id };
    },
    answer(frame) {
      if (frame.type === 'sent' || frame.type === 'peers') {
        const waiter = asked.get(frame.ref);
        if (waiter === undefined) return;
        asked.delete(frame.ref);
        // 返信の受け口は、返信が届きうる前（この場）で作る
        if (frame.type === 'sent' && waiter.waitMs > 0) {
          const id = frame.id;
          waits.set(id, { reply: null });
          setTimeout(() => waits.delete(id), waiter.waitMs).unref();
        }
        waiter.resolve(frame);
      } else if (frame.type === 'error') {
        const waiter = frame.ref === null ? undefined : asked.get(frame.ref);
        if (waiter === undefined) {
          console.error(`ハブが断りました：${frame.code} ${frame.message}`);
          return;
        }
        asked.delete(frame.ref ?? '');
        waiter.reject(new IpcError(409, `${frame.message}（${frame.code}）`));
      }
    },
    disconnected() {
      for (const waiter of asked.values())
        waiter.reject(new IpcError(503, 'ハブとの接続が切れました（送れたかは分かりません）'));
      asked.clear();
    },
    acceptReply(message) {
      const waiting = waits.get(message.replyTo ?? '');
      if (waiting !== undefined) waiting.reply = message;
    },
    takeReply(id) {
      const waiting = waits.get(id);
      if (waiting === undefined) throw new IpcError(404, '返信の受け口がありません。sympathy log で確かめてください');
      const reply = waiting.reply;
      if (reply === null) return { reply: null };
      waits.delete(id);
      return { reply: { from: reply.from, ok: reply.ok, body: reply.body } };
    },
  };
}
