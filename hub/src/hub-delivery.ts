// 配達の規則（docs/protocol.md）：登録で配り直し、終えた依頼の返信を作り、端末へ配る
import { mentionsIn } from '../../shared/mention.ts';
import {
  type Address,
  CLI_PROJECT,
  type ClientFrame,
  type ErrorCode,
  type FileRef,
  type HistoryEntry,
  LIMITS,
  type ProjectInfo,
  parseAddress,
  utf8Length,
} from '../../shared/protocol.ts';
import { type ChatStore, fitHistory } from './chat.ts';
import { type Attachment, emit, type HubConnections } from './hub-connections.ts';
import type { HubFiles } from './hub-files.ts';
import type { HubShared } from './hub-shared.ts';
import type { HubVisibility } from './hub-visibility.ts';
import type { MachineStore } from './store-machines.ts';
import type { MessageStore } from './store-messages.ts';
import { formatAddress, OWNER_ADDRESS, type StoredMessage, toWire } from './store-types.ts';

export type Rejection = { readonly code: ErrorCode; readonly message: string };

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const LOST =
  '常駐プログラムが処理中の依頼を失ったため、失敗にしました。二重の実行を避けるため、再実行はしていません。必要なら、もう一度送ってください。';
const UNREGISTERED = '宛先のプロジェクトが登録から消えたため、処理できませんでした。';
export const STOPPED = '持ち主が止めました。';

export const unknownPeer = (to: string): Rejection => ({
  code: 'unknown_peer',
  message: `宛先 ${to} は登録されていません。宛先の一覧で確かめてください`,
});
export const tooLarge = (what: string): Rejection => ({
  code: 'too_large',
  message: `${what}が大きすぎます（UTF-8 で ${LIMITS.body} バイトまで）`,
});
export const BUSY: Rejection = {
  code: 'busy',
  message: `宛先の未完了が ${LIMITS.pending} 件あります。処理が進んでから送ってください`,
};

/** 期限を過ぎた、セッション外の完了した依頼を消す */
export function purgeExpired(messages: MessageStore): void {
  messages.purgeDone(Date.now() - RETENTION_MS);
}

interface Deps {
  readonly machineStore: MachineStore;
  readonly messageStore: MessageStore;
  readonly chatStore: ChatStore;
  readonly visibility: HubVisibility;
  readonly connections: HubConnections;
  readonly files: HubFiles;
  readonly shared: HubShared;
}

export class HubDelivery {
  private readonly machineStore: MachineStore;
  private readonly messageStore: MessageStore;
  private readonly chatStore: ChatStore;
  private readonly visibility: HubVisibility;
  private readonly connections: HubConnections;
  private readonly files: HubFiles;
  private readonly shared: HubShared;

  constructor(deps: Deps) {
    this.machineStore = deps.machineStore;
    this.messageStore = deps.messageStore;
    this.chatStore = deps.chatStore;
    this.visibility = deps.visibility;
    this.connections = deps.connections;
    this.files = deps.files;
    this.shared = deps.shared;
  }

  onRegister(ws: WebSocket, machine: string, projects: readonly ProjectInfo[], active: readonly string[]): void {
    this.machineStore.replaceProjects(machine, projects);
    // 片付けで生まれる自分宛ての返信を、下の配達と二重に送らない
    ws.serializeAttachment({ machine, state: 'new' } satisfies Attachment);
    emit(ws, { type: 'welcome', machine, rotateDays: this.machineStore.rotateDays(machine) });

    const names = new Set([CLI_PROJECT, ...projects.map((p) => p.name)]);
    const held = new Set(active);
    for (const message of this.messageStore.unfinished(machine)) {
      // 受信箱で対応中のものは、常駐は持っていない
      if (message.state === 'running' && !held.has(message.id) && !this.messageStore.isHeld(message.id)) {
        this.finish(message, false, LOST);
      } else if (!names.has(message.to.project)) this.finish(message, false, UNREGISTERED);
    }

    // 切れている間に消した・止めた依頼を、常駐に捨てさせる
    for (const id of active) {
      const state = this.messageStore.message(id)?.state;
      if (state === undefined || state === 'done') emit(ws, { type: 'cancel', id });
    }

    ws.serializeAttachment({ machine, state: 'ready' } satisfies Attachment);
    for (const message of this.messageStore.unfinished(machine)) {
      if (message.state === 'queued' && !this.messageStore.isHeld(message.id)) this.deliver(ws, message);
    }
    purgeExpired(this.messageStore);
  }

  onDone(ws: WebSocket, machine: string, frame: Extract<ClientFrame, { type: 'done' }>): void {
    const message = this.messageStore.message(frame.id);
    // 済み・知らない ID・他の機械宛ては、何も変えずに done-ok（再送を止める）
    if (message !== null && message.to.machine === machine && message.state !== 'done') {
      // 本文が残るのは、依頼の返信と、セッションの返信への回答
      const stored = message.kind === 'request' || message.session !== null;
      if (stored && utf8Length(frame.body) > LIMITS.body) {
        emit(ws, { type: 'error', ref: null, ...tooLarge('返信の本文') });
        return;
      }
      // 知らない・消えた添付は落とす（回答は失わない）
      const files = this.files.attached(machine, [...new Set(frame.files)]);
      this.finish(message, frame.ok, frame.body, files);
      if (message.kind === 'reply' && message.session !== null && (frame.body !== '' || files.length > 0)) {
        this.note(message, frame.ok, frame.body, files);
      }
      if (frame.ok && message.session !== null) this.forward(message, message.session, frame.body, files);
    }
    emit(ws, { type: 'done-ok', id: frame.id });
    purgeExpired(this.messageStore);
  }

  /** `done` にする。依頼なら返信を作って配る（返信への返信はない） */
  finish(message: StoredMessage, ok: boolean, body: string, files: FileRef[] = []): void {
    const now = Date.now();
    this.messageStore.markDone(message.id, now);
    if (message.kind !== 'request') return;
    const reply: StoredMessage = {
      id: crypto.randomUUID(),
      kind: 'reply',
      from: message.to,
      to: message.from,
      replyTo: message.id,
      ok,
      body,
      hop: message.hop,
      root: message.root,
      // 受け手が失効・登録解除なら届けようがない。残すと、同じ名前の別の機械に配られる。
      // `@owner` は登録にないので、ここで配らずに保管だけになる
      state: this.visibility.isRegistered(message.from) ? 'queued' : 'done',
      createdAt: now,
      session: message.session,
      cause: null,
      files,
      // 画面の指示への返信は、指示した人あて
      person: message.person,
    };
    this.messageStore.insert(reply);
    if (reply.state === 'queued') this.push(reply);
  }

  /** 返信を受けた側の回答は誰にも配らず、セッションに `@owner` 宛ての発言として残す */
  note(received: StoredMessage, ok: boolean, body: string, files: FileRef[]): void {
    this.messageStore.insert({
      id: crypto.randomUUID(),
      kind: 'reply',
      from: received.to,
      to: OWNER_ADDRESS,
      replyTo: received.id,
      ok,
      body,
      hop: received.hop,
      root: received.root,
      state: 'done',
      createdAt: Date.now(),
      session: received.session,
      cause: null,
      files,
      // 誰の指示から始まったか
      person: this.messageStore.message(received.root)?.person ?? '',
    });
  }

  /** 未完了を打ち切る。先に終わっていたら、何もしない（画面を読み直せば結果が出ている） */
  abort(message: StoredMessage): void {
    if (message.state === 'done') return;
    this.messageStore.markDone(message.id, Date.now());
    this.connections.cancel(message.to.machine, message.id);
    this.note(message, false, STOPPED, []);
  }

  deleteMessage(id: string): boolean {
    const message = this.messageStore.message(id);
    if (message === null) return false;
    this.messageStore.deleteMessage(id);
    if (message.kind === 'request' && message.state !== 'done') this.connections.cancel(message.to.machine, id);
    return true;
  }

  /** 会話を許可しているセッションで、`self` が話しかけてよい相手。許可がなければ null */
  talkPeers(session: string, self: Address): string[] | null {
    const workspace = this.chatStore.talkingWorkspace(session);
    // 参加から外れた宛先は、処理の途中でも、もう話しかけられない
    if (workspace === null || !this.chatStore.hasMember(workspace, self)) return null;
    const own = formatAddress(self);
    return this.chatStore
      .members(workspace)
      .filter((member) => this.machineStore.hasProject(member))
      .map(formatAddress)
      .filter((address) => address !== own);
  }

  /** 回答の `@宛先` に、回答を依頼として届ける（F15）。届けない相手は、理由を画面に残す */
  private forward(answered: StoredMessage, session: string, body: string, files: FileRef[]): void {
    const names = mentionsIn(body);
    if (names.size === 0) return;
    const from = answered.to;
    const peers = this.talkPeers(session, from);
    if (peers === null) return;
    // 自分と、この処理で送った相手と、回答が返信として届く依頼主には、重ねて届けない
    const skip = this.messageStore.sentWhile(answered.id).add(formatAddress(from));
    if (answered.kind === 'request') skip.add(formatAddress(answered.from));
    const refused: string[] = [];
    const hop = answered.hop + 1;
    const attached = [...files, ...this.shared.referenced(session, body)];
    for (const name of names) {
      const to = skip.has(name) ? null : parseAddress(name);
      // 登録のない名前は、ただの文
      if (to === null || !this.machineStore.hasProject(to)) continue;
      const why = !peers.includes(name)
        ? 'ワークスペースの参加者ではありません'
        : attached.length > LIMITS.files
          ? `添付と #名前 の共有ファイルが、合わせて ${LIMITS.files} 個を超えます`
          : hop > LIMITS.hop
            ? `受け渡しが上限（${LIMITS.hop} 段）を超えます`
            : this.messageStore.chainRequestCount(answered.root) >= LIMITS.chain
              ? `この指示から始まる依頼が、上限（${LIMITS.chain} 件）に達しました`
              : this.messageStore.pendingCount(to) >= LIMITS.pending
                ? BUSY.message
                : null;
      if (why !== null) {
        refused.push(`- ${name}：${why}`);
        continue;
      }
      const request: StoredMessage = {
        id: crypto.randomUUID(),
        kind: 'request',
        from,
        to,
        replyTo: null,
        ok: true,
        body,
        hop,
        root: answered.root,
        state: 'queued',
        createdAt: Date.now(),
        session,
        cause: answered.id,
        files: attached,
        person: '',
      };
      this.messageStore.insert(request);
      this.push(request);
    }
    if (refused.length > 0) {
      this.note(answered, false, `（sympathy）次の相手には届けていません。\n\n${refused.join('\n')}`, []);
    }
  }

  /** 接続していなければ何もしない。次の register で配る */
  push(message: StoredMessage): void {
    if (this.messageStore.isHeld(message.id)) return;
    const ws = this.connections.readySocket(message.to.machine);
    if (ws !== undefined) this.deliver(ws, message);
  }

  private deliver(ws: WebSocket, message: StoredMessage): void {
    // 画面からの指示は、同じ指示の宛先が複数ありうる。履歴は、指示の全部より前から取る
    const fromOwner = message.from.machine === OWNER_ADDRESS.machine;
    const anchor = fromOwner ? message.root : message.id;
    const history: HistoryEntry[] =
      message.session === null ? [] : fitHistory(this.messageStore.historyBefore(message.session, anchor, message.to));
    const also = fromOwner ? this.messageStore.alsoSentTo(message.root, message.id) : [];
    const talk =
      message.session === null ? null : (this.talkPeers(message.session, message.to)?.slice(0, LIMITS.talk) ?? []);
    const rules = message.session === null ? null : this.chatStore.rulesFor(message.session, message.to);
    const wire = toWire(message, this.visibility.requester(message));
    emit(ws, { type: 'deliver', message: wire, history, also, talk, rules });
  }
}
