// 送信の受け付け：端末の send と、画面からの指示。断る理由があれば、何も保管しない
import {
  type Address,
  CLI_PROJECT,
  type ClientFrame,
  type FileRef,
  LIMITS,
  parseAddress,
  utf8Length,
} from '../../shared/protocol.ts';
import { type ChatStore, titleFrom } from './chat.ts';
import { emit } from './hub-connections.ts';
import { BUSY, type HubDelivery, type Rejection, tooLarge, unknownPeer } from './hub-delivery.ts';
import type { HubFiles } from './hub-files.ts';
import type { HubShared } from './hub-shared.ts';
import type { HubVisibility } from './hub-visibility.ts';
import { ADMIN, type Person } from './people.ts';
import type { MachineStore } from './store-machines.ts';
import type { MessageStore } from './store-messages.ts';
import { formatAddress, OWNER_ADDRESS, type StoredMessage } from './store-types.ts';

type SendFrame = Extract<ClientFrame, { type: 'send' }>;

const NOT_ALLOWED: Rejection = {
  code: 'not_allowed',
  message: 'このセッションでは、端末どうしの会話が許可されていません。頼みたいことは、回答で持ち主に伝えてください',
};
const NOT_MEMBER: Rejection = {
  code: 'not_allowed',
  message: '宛先は、このワークスペースの参加者ではありません。参加者にだけ送れます',
};
const BOX_FULL: Rejection = { code: 'busy', message: `宛先の受信箱がいっぱいです（${LIMITS.held} 件まで）` };
const NO_SESSION: Rejection = {
  code: 'not_allowed',
  message: 'そのセッションはありません。sympathy workspaces で ID を確かめてください',
};
const NO_REACH: Rejection = {
  code: 'not_allowed',
  message: 'この端末には、他の端末への依頼が許可されていません。ハブの画面の「端末」で許可してください',
};
const NO_CROSS: Rejection = {
  code: 'not_allowed',
  message: '別の人の端末へは、同じワークスペースのセッションの中でだけ送れます（--session を指定してください）',
};
const NOT_JOINED: Rejection = { code: 'not_allowed', message: 'このワークスペースの参加者ではなくなりました' };
const TOO_MANY_FILES = `添付と #名前 の共有ファイルは、合わせて ${LIMITS.files} 個までです`;

interface Deps {
  readonly machineStore: MachineStore;
  readonly messageStore: MessageStore;
  readonly chatStore: ChatStore;
  readonly visibility: HubVisibility;
  readonly files: HubFiles;
  readonly shared: HubShared;
  readonly delivery: HubDelivery;
}

export class HubSending {
  private readonly machineStore: MachineStore;
  private readonly messageStore: MessageStore;
  private readonly chatStore: ChatStore;
  private readonly visibility: HubVisibility;
  private readonly files: HubFiles;
  private readonly shared: HubShared;
  private readonly delivery: HubDelivery;

  constructor(deps: Deps) {
    this.machineStore = deps.machineStore;
    this.messageStore = deps.messageStore;
    this.chatStore = deps.chatStore;
    this.visibility = deps.visibility;
    this.files = deps.files;
    this.shared = deps.shared;
    this.delivery = deps.delivery;
  }

  /**
   * 画面からの指示（送り主 `@owner`・新しい連鎖）。宛先ごとに 1 件の依頼にし、全部の起点を同じにする。
   * セッションがなければ null、1 つでも断る理由があれば、どれも送らずに理由を返す
   */
  sendAsOwner(
    person: Person,
    workspaceId: string,
    sessionId: string,
    to: readonly string[],
    body: string,
    fileIds: readonly string[],
    later = false,
  ): { error: string | null; files: FileRef[] } | null {
    if (this.visibility.sessionFor(person, workspaceId, sessionId) === null) return null;
    const ids = [...new Set(fileIds)];
    // 断るときも、上げ終えた添付は画面に残す
    const files = this.files.attached(OWNER_ADDRESS.machine, ids.slice(0, LIMITS.files), person);
    const refuse = (error: string) => ({ error, files });
    const choose = 'ワークスペースの参加者から宛先を選んでください';
    const recipients = [...new Set(to)];
    if (recipients.length === 0) return refuse(choose);
    if (recipients.length > LIMITS.recipients) return refuse(`宛先は ${LIMITS.recipients} 件までです`);
    const addresses: Address[] = [];
    for (const value of recipients) {
      const address = parseAddress(value);
      if (address === null || !this.chatStore.hasMember(workspaceId, address)) return refuse(choose);
      if (!this.machineStore.hasProject(address)) return refuse(unknownPeer(value).message);
      const full = this.full(address, later);
      if (full !== null) return refuse(`${value}：${full.message}`);
      addresses.push(address);
    }
    if (body.trim() === '') return refuse('指示を入力してください');
    if (utf8Length(body) > LIMITS.body) return refuse(tooLarge('本文').message);
    if (ids.length > LIMITS.files) return refuse(`添付は ${LIMITS.files} 個までです`);
    if (files.length !== ids.length) return refuse('添付したファイルが見つかりません。添付し直してください');
    const attached = [...files, ...this.shared.referenced(sessionId, body)];
    if (attached.length > LIMITS.files) return refuse(TOO_MANY_FILES);

    const root = crypto.randomUUID();
    const createdAt = Date.now();
    const requests = addresses.map(
      (address, i): StoredMessage => ({
        id: i === 0 ? root : crypto.randomUUID(),
        kind: 'request',
        from: OWNER_ADDRESS,
        to: address,
        replyTo: null,
        ok: true,
        body,
        hop: 0,
        root,
        state: 'queued',
        createdAt,
        session: sessionId,
        cause: null,
        files: attached,
        person,
      }),
    );
    this.chatStore.nameIfUntitled(sessionId, titleFrom(body));
    // 配るときに「ほかの宛先」を読むので、全部を保管してから配る
    for (const request of requests) this.messageStore.insert(request);
    if (later) for (const request of requests) this.messageStore.hold(request.id);
    for (const request of requests) this.delivery.push(request);
    return { error: null, files };
  }

  onSend(ws: WebSocket, machine: string, frame: SendFrame): void {
    const request = this.accept(machine, frame);
    if ('code' in request) {
      emit(ws, { type: 'error', ref: frame.ref, ...request });
      return;
    }
    this.messageStore.insert(request);
    if (frame.later === true) this.messageStore.hold(request.id);
    if (frame.session !== null) this.chatStore.nameIfUntitled(frame.session, titleFrom(frame.body));
    emit(ws, { type: 'sent', ref: frame.ref, id: request.id });
    this.delivery.push(request);
  }

  /** 宛先が受けられる数を超えるなら、断る理由 */
  private full(to: Address, later: boolean): Rejection | null {
    if (later) return this.messageStore.heldCount(to) >= LIMITS.held ? BOX_FULL : null;
    return this.messageStore.pendingCount(to) >= LIMITS.pending ? BUSY : null;
  }

  /** 送ってよければ保管する依頼、だめなら断る理由 */
  private accept(machine: string, frame: SendFrame): StoredMessage | Rejection {
    // 送り主の機械はキーから決まる。申告はプロジェクト名だけ
    const from: Address = { machine, project: frame.from };
    if (!this.visibility.isRegistered(from)) {
      return {
        code: 'unknown_project',
        message: `送り主のプロジェクト ${frame.from} は、ハブに登録されていません`,
      };
    }
    const to = parseAddress(frame.to);
    if (to !== null && formatAddress(to) === formatAddress(from)) {
      return { code: 'self_send', message: '自分自身には送れません。別の宛先を指定してください' };
    }
    if (to === null || !this.machineStore.hasProject(to)) return unknownPeer(frame.to);
    if (utf8Length(frame.body) > LIMITS.body) return tooLarge('本文');
    const ids = [...new Set(frame.files)];
    const files = this.files.attached(machine, ids);
    if (files.length !== ids.length) {
      return {
        code: 'unknown_file',
        message: '添えるファイルがハブにありません。消されたか、この端末が送ったものではありません。添え直してください',
      };
    }

    const id = crypto.randomUUID();
    let hop = 0;
    let root: string = id;
    let session: string | null = null;
    if (from.project === CLI_PROJECT) {
      if (frame.cause !== null) return { code: 'bad_cause', message: 'CLI からの送信には cause を指定できません' };
      if (frame.session !== null) {
        const workspace = this.chatStore.workspaceOf(frame.session);
        // 持ち主が使えないワークスペースは、ないものと同じ
        if (workspace === null || !this.visibility.sees(this.machineStore.ownerOf(machine) ?? ADMIN, workspace))
          return NO_SESSION;
        if (!this.chatStore.hasMember(workspace, to)) return NOT_MEMBER;
        session = frame.session;
      }
    } else {
      if (frame.session !== null) return { code: 'not_allowed', message: 'セッションを指定できるのは CLI だけです' };
      const cause = frame.cause === null ? null : this.messageStore.message(frame.cause);
      if (cause === null || formatAddress(cause.to) !== formatAddress(from)) {
        return { code: 'bad_cause', message: 'いま処理しているメッセージがないため、送れません' };
      }
      hop = cause.hop + 1;
      root = cause.root;
      session = cause.session;
    }
    // キーが 1 本漏れても、他の端末を動かせないように。セッションの中のエージェントは、下の会話の許可が決める
    const agentInSession = session !== null && from.project !== CLI_PROJECT;
    if (!agentInSession && to.machine !== machine && !this.machineStore.mayReach(machine)) return NO_REACH;
    // 持ち主の違う端末どうしは、共有しているセッションの中でだけ
    if (session === null && this.machineStore.ownerOf(machine) !== this.machineStore.ownerOf(to.machine))
      return NO_CROSS;
    if (agentInSession && session !== null) {
      const workspace = this.chatStore.workspaceOf(session);
      if (workspace === null || !this.chatStore.hasMember(workspace, from)) return NOT_JOINED;
      const peers = this.delivery.talkPeers(session, from);
      if (peers === null) return NOT_ALLOWED;
      if (!peers.includes(formatAddress(to))) return NOT_MEMBER;
    }
    if (hop > LIMITS.hop) {
      return { code: 'hop_limit', message: `依頼の連鎖が深さの上限（${LIMITS.hop}）を超えます` };
    }
    if (this.messageStore.chainRequestCount(root) >= LIMITS.chain) {
      return { code: 'chain_limit', message: `1 つの連鎖の依頼は ${LIMITS.chain} 件までです` };
    }
    const attached = session === null ? files : [...files, ...this.shared.referenced(session, frame.body)];
    if (attached.length > LIMITS.files) return { code: 'too_large', message: TOO_MANY_FILES };
    const full = this.full(to, frame.later === true);
    if (full !== null) return full;

    return {
      id,
      kind: 'request',
      from,
      to,
      replyTo: null,
      ok: true,
      body: frame.body,
      hop,
      root,
      state: 'queued',
      createdAt: Date.now(),
      session,
      cause: frame.cause,
      files: attached,
      person: '',
    };
  }
}
