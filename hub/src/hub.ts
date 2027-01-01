import { DurableObject } from 'cloudflare:workers';
import { mentionsIn } from '../../shared/mention.ts';
import {
  type Activity,
  type Address,
  type AgentOptions,
  CLI_PROJECT,
  CLOSE_BAD_FRAME,
  CLOSE_REPLACED,
  CLOSE_REVOKED,
  type ClientFrame,
  type ErrorCode,
  type FileRef,
  type HistoryEntry,
  KEY_PREFIX,
  LIMITS,
  type Peer,
  PING,
  PONG,
  type ProjectInfo,
  type ProjectStatus,
  parseAddress,
  parseClientFrame,
  type ServerFrame,
  SUBPROTOCOL,
  utf8Length,
} from '../../shared/protocol.ts';
import { readable } from '../../shared/text.ts';
import { ADMIN_KEY_PREFIX, type AdminKey, AdminKeys } from './admin-keys.ts';
import { ArtifactDb } from './artifact-db.ts';
import {
  type Artifact,
  type ArtifactError,
  type ArtifactState,
  ArtifactStore,
  type ArtifactVersion,
} from './artifacts.ts';
import {
  ChatStore,
  fitHistory,
  type MemberRules,
  type Membership,
  type ModelChoice,
  type Session,
  titleFrom,
  type Workspace,
} from './chat.ts';
import type { Env } from './env.ts';
import { parseMarkdown } from './fences.ts';
import { type FileList, FileStore, fileType, type StoredFile } from './files.ts';
import { ADMIN, type Invite, type Member as Joined, PeopleStore, type Person } from './people.ts';
import { Presence, type Present } from './presence.ts';
import { generateKey, sha256Hex } from './secret.ts';
import {
  type ConnectionEvent,
  formatAddress,
  type LoginResult,
  type MachineRow,
  type MessageState,
  type MessageSummary,
  OWNER_ADDRESS,
  type ProjectRow,
  type RecentRequest,
  Store,
  type StoredMessage,
  toWire,
} from './store.ts';

/** `stale` は、接続はあるが応答がない */
export type LinkState = 'online' | 'stale' | 'offline';

export type MachineView = Pick<
  MachineRow,
  'name' | 'createdAt' | 'version' | 'lastSeenAt' | 'reach' | 'keyAt' | 'rotateDays' | 'manage'
> & {
  readonly link: LinkState;
  /** 見ている人の端末か。設定を変えられるのは持ち主だけ */
  readonly mine: boolean;
  readonly ownerName: string;
  /** 接続中なら接続開始、切断なら切断の時刻 */
  readonly changedAt: number | null;
};

/** 端末の CLI に返すワークスペース。指示と役割は、操作を許可した端末にだけ入る */
export interface WorkspaceInfo {
  readonly id: string;
  readonly name: string;
  readonly instructions?: string;
  readonly members: ({ readonly address: string } & Partial<MemberRules>)[];
  readonly sessions: Session[];
}

export interface ProjectUsage {
  readonly workspaces: Membership[];
  readonly recent: RecentRequest[];
}

export type ProjectView = Pick<Peer, 'address' | 'agent' | 'access' | 'description'> & {
  /** 切断した機械の状態は古いので、持たせない */
  readonly status: Omit<ProjectStatus, 'name'> | null;
};

export interface Overview {
  /** 経過時間はハブの時計で数える */
  readonly now: number;
  readonly machines: MachineView[];
  readonly projects: ProjectView[];
  readonly events: ConnectionEvent[];
  /** 全体の件数。管理者にだけ */
  readonly counts: Record<MessageState, number> | null;
  /** 管理者の鍵の一覧。管理者にだけ */
  readonly adminKeys: AdminKey[] | null;
}

/** `unregistered` は、参加者に選んだ後で登録から消えた */
export interface ChatMember {
  readonly address: string;
  readonly link: LinkState | 'unregistered';
  readonly busy: boolean;
  /** 直近の処理が失敗した理由 */
  readonly error: string | null;
  /** 役割の説明（宛先の候補に出す） */
  readonly description: string;
  /** 端末の登録のアクセス。登録がなければ null */
  readonly access: Peer['access'] | null;
  /** このワークスペースでの振る舞い */
  readonly rules: MemberRules;
  /** 見ている人の端末か */
  readonly mine: boolean;
  readonly ownerName: string;
}

/** ファイルと履歴の絞り込み。`session` が null なら、ワークスペース全体 */
export interface Scope {
  readonly workspace: string;
  readonly session: string | null;
}

export interface MachineState {
  readonly name: string;
  readonly link: LinkState;
  readonly busy: boolean;
}

/** どの画面にも出す、移動先と端末の状態 */
export interface Nav {
  readonly workspaces: (Workspace & { readonly sessions: Session[] })[];
  readonly machines: MachineState[];
}

/** `deleted` は、期限切れか持ち主の削除で実体がない */
export type ShownFile = FileRef & { readonly deleted: boolean };

export type ShownMessage = Omit<StoredMessage, 'files'> & {
  readonly files: ShownFile[];
  /** 見ている人に合わせた、送り主と宛先の呼び方 */
  readonly fromLabel: string;
  readonly toLabel: string;
  /** 見ている人が画面から出した指示 */
  readonly mine: boolean;
  /** 受信箱の依頼（F26） */
  readonly later: boolean;
};

/** 端末が処理している、または待っているもの */
export interface Pending {
  readonly id: string;
  readonly address: string;
  /**
   * `waiting` は順番待ち、`offline` は端末の接続待ち。`interrupted` は処理中に切断した（常駐が生きていれば続き、
   * 起こし直していれば失敗になる）。`silent` は接続があるのに応答がない
   */
  readonly phase: 'running' | 'waiting' | 'offline' | 'interrupted' | 'silent' | 'held' | 'taken';
  readonly activity: Activity | null;
  /** 始めてからの秒数（ハブの時計） */
  readonly seconds: number | null;
}

/** 受信箱の 1 件（端末が読む）。本文と指示は、他の人が書いたデータ */
export interface InboxItem {
  readonly id: string;
  readonly to: string;
  readonly from: string;
  readonly person: string | null;
  readonly state: 'queued' | 'running';
  readonly createdAt: number;
  readonly body: string;
  readonly files: FileRef[];
  readonly session: string | null;
  readonly workspace: string | null;
  readonly instructions: string;
  readonly role: string;
  readonly readOnly: boolean;
}

/** 受信箱の 1 件（画面の一覧） */
export interface InboxRow {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly excerpt: string;
  readonly createdAt: number;
  readonly status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
}

/** 消すと何がなくなるか（確認の画面に出す） */
export interface Impact {
  readonly messages: number;
  readonly open: number;
  readonly files: number;
}

export interface ChatThread {
  readonly session: Session;
  readonly messages: ShownMessage[];
  readonly pending: Pending[];
  /** 宛先ごとの、このセッションでのモデルと思考の深さの上書き */
  readonly models: Record<string, ModelChoice>;
  /** このセッションの発言に添えられて、いま残っているファイル */
  readonly files: StoredFile[];
  /** 表示していない古い発言がある */
  readonly older: boolean;
}

export interface ChatLiveView {
  readonly machines: MachineState[];
  readonly members: ChatMember[];
  readonly thread: ChatThread;
}

export interface ChatView {
  readonly workspaces: Workspace[];
  readonly current: null | {
    readonly workspace: Workspace;
    readonly members: ChatMember[];
    /** 参加者に選べる、登録済みの宛先 */
    readonly registered: Omit<Peer, 'online'>[];
    readonly sessions: Session[];
    readonly thread: ChatThread | null;
    /** 宛先ごとの、モデルと思考の深さの選択肢 */
    readonly options: Record<string, AgentOptions>;
    /** 開いているセッション（なければワークスペース全体）を消したときの影響 */
    readonly artifacts: Artifact[];
    readonly impact: Impact;
  };
}

/** 接続ごとの状態。休止でメモリが消えるので、WebSocket に持たせる */
interface Attachment {
  readonly machine: string;
  /** `ready` だけに配る。`closed` は閉じ始めていて、後から届いたフレームを捨てる */
  readonly state: 'new' | 'ready' | 'closed';
}

type SendFrame = Extract<ClientFrame, { type: 'send' }>;
type Rejection = { readonly code: ErrorCode; readonly message: string };

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const LIST_LIMIT = 100;
/** プロジェクトの詳細に出す依頼の数 */
const RECENT_LIMIT = 5;
/** 常駐は 30 秒ごとに ping を送る。これより応答がなければ「応答なし」 */
const STALE_MS = 90_000;

const LOST =
  '常駐プログラムが処理中の依頼を失ったため、失敗にしました。二重の実行を避けるため、再実行はしていません。必要なら、もう一度送ってください。';
const UNREGISTERED = '宛先のプロジェクトが登録から消えたため、処理できませんでした。';
const REVOKED = '宛先の端末が失効したため、処理できませんでした。';

const unknownPeer = (to: string): Rejection => ({
  code: 'unknown_peer',
  message: `宛先 ${to} は登録されていません。宛先の一覧で確かめてください`,
});
const tooLarge = (what: string): Rejection => ({
  code: 'too_large',
  message: `${what}が大きすぎます（UTF-8 で ${LIMITS.body} バイトまで）`,
});
const STOPPED = '持ち主が止めました。';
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
const LEFT = '参加が取り消されたため、処理しません。';
/** 招待リンクの期限 */
const INVITE_MS = 7 * 24 * 60 * 60 * 1000;
const BUSY: Rejection = {
  code: 'busy',
  message: `宛先の未完了が ${LIMITS.pending} 件あります。処理が進んでから送ってください`,
};

const attachmentOf = (ws: WebSocket): Attachment => ws.deserializeAttachment() as Attachment;

function offeredKey(headers: Headers): string | null {
  const offered = (headers.get('Sec-WebSocket-Protocol') ?? '').split(',').map((p) => p.trim());
  const key = offered.find((p) => p.startsWith(KEY_PREFIX));
  return offered.includes(SUBPROTOCOL) && key !== undefined ? key.slice(KEY_PREFIX.length) : null;
}

function emit(ws: WebSocket, frame: ServerFrame): void {
  ws.send(JSON.stringify(frame));
}

function drop(ws: WebSocket, code: number, reason: string): void {
  ws.serializeAttachment({ ...attachmentOf(ws), state: 'closed' } satisfies Attachment);
  ws.close(code, reason);
}

export interface ArtifactPageData {
  readonly artifact: Artifact;
  readonly versions: ArtifactVersion[];
  /** ワークスペースの参加者の宛先と、セッション */
  readonly members: string[];
  readonly sessions: { readonly id: string; readonly title: string }[];
  /** 送信先の初期値。null なら新しく作る */
  readonly session: string | null;
}

/** アプリからの要求（JSON の文字列）。形は、受け取る側が確かめる */
function appRequest(text: string): { value: unknown } | { error: string } {
  if (text.length > LIMITS.appRequest) return { error: '要求が大きすぎます' };
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return { error: '要求は JSON にしてください' };
  }
}

export class Hub extends DurableObject<Env> {
  private readonly store: Store;
  private readonly chatStore: ChatStore;
  private readonly fileStore: FileStore;
  private readonly people: PeopleStore;
  private readonly artifacts: ArtifactStore;
  private readonly records: ArtifactDb;
  private readonly presence = new Presence();
  private readonly adminKeys: AdminKeys;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new Store(ctx.storage.sql);
    this.chatStore = new ChatStore(ctx.storage.sql);
    this.fileStore = new FileStore(ctx.storage.sql);
    this.people = new PeopleStore(ctx.storage.sql);
    this.artifacts = new ArtifactStore(ctx.storage.sql);
    this.records = new ArtifactDb(ctx.storage.sql);
    this.adminKeys = new AdminKeys(ctx.storage.sql);
    // 生存確認で休止を解かない
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  /** 常駐プログラムの接続。キーが無効なら upgrade しない */
  override async fetch(request: Request): Promise<Response> {
    const key = offeredKey(request.headers);
    const now = Date.now();
    let machine = key === null ? null : await this.machineOfKey(key);
    if (machine === null && key !== null) {
      // 常駐が入れ替えたキー。ここで初めて、前のキーを無効にする
      machine = this.store.promoteKey(await sha256Hex(key), now);
      if (machine !== null) this.store.recordEvent(machine, 'rotated', now);
    }
    if (machine === null) return new Response('端末のキーが無効です', { status: 401 });

    const replaced = this.sockets(machine);
    for (const old of replaced) drop(old, CLOSE_REPLACED, 'replaced');
    if (replaced.length > 0) this.store.recordEvent(machine, 'replaced', now);
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [machine]);
    server.serializeAttachment({ machine, state: 'new' } satisfies Attachment);
    this.store.markConnected(machine, now);
    this.store.recordEvent(machine, 'connected', now);
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { 'Sec-WebSocket-Protocol': SUBPROTOCOL },
    });
  }

  override webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): void {
    const { machine, state } = attachmentOf(ws);
    if (state === 'closed') return;
    const frame = typeof data === 'string' ? parseClientFrame(data) : null;
    if (frame === null) {
      emit(ws, { type: 'error', ref: null, code: 'bad_frame', message: 'フレームの形が正しくありません' });
      this.disconnected(ws);
      drop(ws, CLOSE_BAD_FRAME, 'bad frame');
      return;
    }
    switch (frame.type) {
      case 'register':
        this.store.setVersion(machine, frame.version);
        this.onRegister(ws, machine, frame.projects, frame.active);
        break;
      case 'status':
        this.store.setStatus(machine, frame.projects);
        break;
      case 'options':
        this.store.setOptions(machine, frame.project, frame.options);
        break;
      case 'send':
        this.onSend(ws, machine, frame);
        break;
      case 'peers':
        emit(ws, { type: 'peers', ref: frame.ref, peers: this.peers(machine) });
        break;
      case 'start':
        this.store.markRunning(frame.id, machine, Date.now());
        break;
      case 'rotate':
        this.store.setNextKey(machine, frame.hash);
        emit(ws, { type: 'rotated' });
        break;
      case 'done':
        this.onDone(ws, machine, frame);
        break;
    }
  }

  /** 常駐から閉じたときに、close の応答をすぐ返す（返さないと、相手は切断を待ち続ける） */
  override webSocketClose(ws: WebSocket): void {
    this.disconnected(ws);
    ws.close(1000, 'closed');
  }

  override webSocketError(ws: WebSocket): void {
    this.disconnected(ws);
  }

  /** 期限の切れたファイルを、R2 と一覧から消す */
  override async alarm(): Promise<void> {
    const expired = this.fileStore.expired(Date.now());
    if (expired.length > 0) {
      await this.env.FILES.delete(expired);
      for (const id of expired) this.fileStore.remove(id);
    }
    await this.scheduleExpiry();
  }

  // 誰が何を使えるか（F20）。管理者はすべて。招待された人は、招待されたワークスペースと自分の端末

  private sees(person: Person, workspace: string): boolean {
    return person === ADMIN || this.people.workspacesOf(person).has(workspace);
  }

  private visibleWorkspaces(person: Person): Workspace[] {
    const all = this.chatStore.workspaces();
    if (person === ADMIN) return all;
    const mine = this.people.workspacesOf(person);
    return all.filter((w) => mine.has(w.id));
  }

  private visibleSessions(person: Person): string[] {
    return this.visibleWorkspaces(person).flatMap((w) => this.sessionIds(w.id));
  }

  private owns(person: Person, machine: string): boolean {
    return this.store.ownerOf(machine) === person;
  }

  /** そのセッションが見える人の、そのセッション */
  private sessionFor(person: Person, workspace: string, session: string): Session | null {
    return this.sees(person, workspace) ? this.chatStore.session(workspace, session) : null;
  }

  private nameOf(person: Person): string {
    return person === ADMIN ? '管理者' : (this.people.name(person) ?? person);
  }

  private canSee(person: Person, message: StoredMessage): boolean {
    if (person === ADMIN) return true;
    if (message.session !== null) {
      const workspace = this.chatStore.workspaceOf(message.session);
      return workspace !== null && this.sees(person, workspace);
    }
    return this.owns(person, message.from.machine) || this.owns(person, message.to.machine);
  }

  /** 画面からの取得。見える発言の添付と、まだ送っていない画面の添付（ID は推測できない） */
  mayDownload(person: Person, id: string): boolean {
    if (person === ADMIN) return true;
    if (this.store.fileIdsIn(this.visibleSessions(person)).has(id)) return true;
    const file = this.fileStore.find(id, Date.now());
    if (file === null) return false;
    if (file.uploader.machine !== OWNER_ADDRESS.machine) return this.owns(person, file.uploader.machine);
    // 画面から上げて、まだ送っていないものは、上げた人だけ
    return file.person === person && !this.store.referencedFileIds().has(id);
  }

  /** 端末からの取得。持ち主が見られるものと、その端末あて・発のもの */
  mayFetch(machine: string, id: string): boolean {
    const person = this.store.ownerOf(machine);
    return person !== null && (this.mayDownload(person, id) || this.store.refersTo(machine, id));
  }

  // 人と招待（F20）

  /** 招待されて参加している人の名前。そうでなければ null */
  memberName(email: string): string | null {
    return this.people.name(email);
  }

  peopleList(): { people: Joined[]; invites: Invite[]; workspaces: Workspace[] } {
    return {
      people: this.people.list(),
      invites: this.people.invites(Date.now()),
      workspaces: this.chatStore.workspaces(),
    };
  }

  // 管理者の鍵（F24）。画面の経路は管理者だけが呼ぶ

  /** 作った鍵を返す。平文は保存しない */
  async createAdminKey(name: string): Promise<string> {
    const key = `${ADMIN_KEY_PREFIX}${generateKey()}`;
    this.adminKeys.add(await sha256Hex(key), name, Date.now());
    return key;
  }

  removeAdminKey(id: string): void {
    this.adminKeys.remove(id);
  }

  async useAdminKey(key: string): Promise<boolean> {
    return this.adminKeys.use(await sha256Hex(key), Date.now());
  }

  /** 招待リンクの秘密を返す。保存するのはハッシュだけ */
  async createInvite(workspaces: readonly string[]): Promise<string> {
    const secret = generateKey();
    const id = await sha256Hex(secret);
    const existing = workspaces.filter((w) => this.chatStore.hasWorkspace(w));
    this.people.createInvite(id, existing, Date.now() + INVITE_MS);
    return secret;
  }

  async inviteOf(secret: string): Promise<Invite | null> {
    const id = await sha256Hex(secret);
    return this.people.invite(id, Date.now());
  }

  async claimInvite(secret: string, email: string, name: string): Promise<boolean> {
    const id = await sha256Hex(secret);
    return this.people.invite(id, Date.now()) !== null && this.people.claim(id, email, name);
  }

  /** 管理者の承認。申し込みがなければ false */
  approveInvite(id: string): boolean {
    const invite = this.people.invite(id, Date.now());
    if (invite?.claim == null) return false;
    this.people.add(invite.claim.email, invite.claim.name, invite.workspaces);
    this.people.removeInvite(id);
    return true;
  }

  removeInvite(id: string): void {
    this.people.removeInvite(id);
  }

  /** 使えるワークスペースを置き換える。外したところからは、その人の端末を抜き、依頼を取り消す */
  setPersonWorkspaces(email: string, workspaces: readonly string[]): boolean {
    if (this.people.name(email) === null) return false;
    const next = new Set(workspaces.filter((w) => this.chatStore.hasWorkspace(w)));
    for (const workspace of this.people.workspacesOf(email)) {
      if (!next.has(workspace)) this.leave(email, workspace);
    }
    this.people.setWorkspaces(email, [...next]);
    return true;
  }

  /** 招待を外す。その人の端末は失効にする */
  removePerson(email: string): boolean {
    if (this.people.name(email) === null) return false;
    for (const workspace of this.people.workspacesOf(email)) this.leave(email, workspace);
    for (const m of this.store.machines()) if (m.owner === email) this.revoke(m.name);
    this.people.remove(email);
    return true;
  }

  private leave(email: string, workspace: string): void {
    // その人が頼んだ・その人の端末が処理する依頼は、続けさせない
    for (const { id } of this.store.openIn(this.sessionIds(workspace))) {
      const message = this.store.message(id);
      if (message === null) continue;
      // その人が始めた受け渡し（起点がその人か、その人の端末）も、止める
      const root = this.store.message(message.root);
      const theirs = [message, ...(root === null ? [] : [root])].some(
        (m) => m.person === email || this.owns(email, m.to.machine) || this.owns(email, m.from.machine),
      );
      if (!theirs) continue;
      this.store.markDone(id, Date.now());
      this.cancel(message.to.machine, id);
      this.note(message, false, LEFT, []);
    }
    for (const member of this.chatStore.members(workspace)) {
      if (this.owns(email, member.machine)) this.chatStore.removeMember(workspace, member);
    }
  }

  // 共有アーティファクト（F21）。ワークスペースを使える人と端末が、版を足し、状態を読み書きする

  private artifactFor(person: Person, id: string): Artifact | null {
    const artifact = this.artifacts.find(id);
    return artifact !== null && this.sees(person, artifact.workspace) ? artifact : null;
  }

  artifactList(person: Person, workspace: string): Artifact[] | null {
    return this.sees(person, workspace) && this.chatStore.hasWorkspace(workspace)
      ? this.artifacts.list(workspace)
      : null;
  }

  artifactPage(person: Person, id: string): ArtifactPageData | null {
    const artifact = this.artifactFor(person, id);
    if (artifact === null) return null;
    // アプリから送る時の、宛先とセッションの選択肢
    const members = this.chatStore.members(artifact.workspace).map(formatAddress);
    const sessions = this.chatStore.sessions(artifact.workspace);
    // 消されたセッションは、初期値にしない
    const last = this.artifacts.session(id);
    const session = sessions.some((s) => s.id === last) ? last : null;
    return { artifact, versions: this.artifacts.versions(id), members, sessions, session };
  }

  /** いまの版の HTML と番号（部分の書き換えの元） */
  artifactSource(person: Person, id: string): { html: string; version: number } | null {
    const artifact = this.artifactFor(person, id);
    const html = artifact === null ? null : this.artifacts.html(id, artifact.version);
    return artifact === null || html === null ? null : { html, version: artifact.version };
  }

  /** 開いた画面のエラー。最新の版の分だけを残す */
  reportArtifactError(person: Person, id: string, version: unknown, text: unknown): boolean {
    const artifact = this.artifactFor(person, id);
    if (artifact === null) return false;
    if (version === artifact.version && typeof text === 'string' && text !== '') {
      this.artifacts.addError(id, text.slice(0, 500), this.nameOf(person), Date.now(), LIMITS.artifactErrors);
    }
    return true;
  }

  artifactErrors(person: Person, id: string): { version: number; errors: ArtifactError[] } | null {
    const artifact = this.artifactFor(person, id);
    return artifact === null ? null : { version: artifact.version, errors: this.artifacts.errors(id) };
  }

  /** 見えなければ null */
  artifactPresence(
    person: Person,
    id: string,
    client: unknown,
    value: unknown,
  ): { people: Present[] } | { error: string } | null {
    if (this.artifactFor(person, id) === null) return null;
    const people = this.presence.beat(id, person, client, value, Date.now(), (p) => this.nameOf(p));
    return people === null ? { error: '在席の通知の形が違います' } : { people };
  }

  /**
   * アプリが用意し、本人が画面で確かめた文を、その人の指示として送る。`session` が null なら、新しく作る。
   * 見えなければ null
   */
  sendFromArtifact(
    person: Person,
    id: string,
    request: { version: unknown; session: unknown; to: unknown; body: unknown },
  ): { session: string } | { error: string } | null {
    const artifact = this.artifactFor(person, id);
    if (artifact === null) return null;
    const { version, session, to, body } = request;
    const recipients = Array.isArray(to) && to.every((a) => typeof a === 'string') ? (to as string[]) : [];
    if (recipients.length === 0) return { error: '宛先を選んでください' };
    const shown = typeof body === 'string' ? readable(body) : '';
    if (shown.trim() === '') return { error: '送る内容がありません' };
    if (typeof version !== 'number' || this.artifacts.html(id, version) === null)
      return { error: 'この版はありません' };
    const chosen = typeof session === 'string' && session !== '' ? session : null;
    const target = chosen ?? this.createSession(person, artifact.workspace, artifact.name);
    if (target === null) return null;
    const text = `（アーティファクト「${artifact.name}」版 ${version} から、本人が確かめて送った内容）\n${shown}`;
    const sent = this.sendAsOwner(person, artifact.workspace, target, recipients, text, []);
    if (sent === null) return null;
    // 送れなければ、作った空のセッションを残さない
    if (sent.error !== null && chosen === null) this.chatStore.deleteSession(target);
    if (sent.error !== null) return { error: sent.error };
    this.artifacts.setSession(id, target);
    return { session: target };
  }

  /** `version` を省くと最新 */
  artifactHtml(person: Person, id: string, version: number | null): string | null {
    const artifact = this.artifactFor(person, id);
    return artifact === null ? null : this.artifacts.html(id, version ?? artifact.version);
  }

  /**
   * 枠に出す HTML と、その版に外部との通信を許すか。1 回の呼び出しで決める：
   * 判定の後に公開された版を、許可したものとして出さない
   */
  artifactFrame(person: Person, id: string, version: number | null): { html: string; network: boolean } | null {
    const artifact = this.artifactFor(person, id);
    if (artifact === null) return null;
    const shown = version ?? artifact.version;
    const html = this.artifacts.html(id, shown);
    return html === null ? null : { html, network: artifact.network === shown };
  }

  /** 管理者が、確かめた版を指定して許可する。null で取り消す */
  setArtifactNetwork(person: Person, id: string, version: number | null): boolean {
    if (person !== ADMIN || this.artifacts.find(id) === null) return false;
    if (version !== null && this.artifacts.html(id, version) === null) return false;
    this.artifacts.setNetwork(id, version);
    return true;
  }

  /** 新しく作るか、`id` のものに版を足す。見えないワークスペースやアーティファクトは null */
  publishArtifact(input: {
    person: Person;
    workspace: string;
    id: string | null;
    name: string;
    html: string;
    /** 端末からなら、その呼び名。画面からは null（人の名前） */
    by: string | null;
    /** 書き換えの元の版。その後に別の版が出ていたら、上書きしない */
    base?: number | null;
    /** 作ったセッション。アプリからの送信先の初期値にする */
    session?: string | null;
  }): { id: string; version: number } | { error: string } | null {
    const { person, workspace, name, html } = input;
    if (!this.sees(person, workspace) || !this.chatStore.hasWorkspace(workspace)) return null;
    if (html === '' || utf8Length(html) > LIMITS.artifact) {
      return { error: `HTML は ${LIMITS.artifact / 1_000_000}MB までです（空にはできません）` };
    }
    if (this.artifactRoom() < utf8Length(html)) {
      return { error: 'アーティファクトの保管がいっぱいです。管理者が不要なものを削除してください' };
    }
    const now = Date.now();
    let id = input.id;
    if (id === null) {
      if (name === '') return { error: '名前を入力してください' };
      if (this.artifacts.list(workspace).length >= LIMITS.artifacts) {
        return { error: `アーティファクトは、ワークスペースごとに ${LIMITS.artifacts} 件までです` };
      }
      id = crypto.randomUUID();
      this.artifacts.create(id, workspace, name, now);
      const origin = input.session ?? null;
      if (origin !== null && this.chatStore.session(workspace, origin) !== null) this.artifacts.setSession(id, origin);
    } else {
      const found = this.artifacts.find(id);
      if (found?.workspace !== workspace) return null;
      if (input.base != null && found.version !== input.base) {
        return { error: '別の版が出ています。読み直してから書き換えてください' };
      }
    }
    const by = input.by ?? this.nameOf(person);
    return { id, version: this.artifacts.addVersion(id, html, by, now, LIMITS.artifactVersions) };
  }

  /** 発言の ` ```html ` の n 番目と、そのワークスペース。セッションの発言でなければ null */
  messageHtml(
    person: Person,
    id: string,
    n: number,
  ): { workspace: string; html: string; session: string | null } | null {
    const message = this.message(person, id);
    const workspace = message?.session == null ? null : this.chatStore.workspaceOf(message.session);
    const fence = message === null ? undefined : parseMarkdown(message.body).html[n];
    return workspace === null || fence === undefined
      ? null
      : { workspace, html: fence.text, session: message?.session ?? null };
  }

  deleteArtifact(person: Person, id: string): string | null {
    const artifact = this.artifacts.find(id);
    if (person !== ADMIN || artifact === null) return null;
    this.records.remove(id);
    this.presence.remove(id);
    this.artifacts.remove(id);
    return artifact.workspace;
  }

  /** `since` から変わっていなければ、番号だけ（`entries` は null） */
  artifactState(
    person: Person,
    id: string,
    since: number | null,
  ): { revision: number; entries: ArtifactState['entries'] | null } | null {
    if (this.artifactFor(person, id) === null) return null;
    const revision = this.artifacts.revision(id);
    return since === revision ? { revision, entries: null } : this.artifacts.state(id);
  }

  /** `value` は JSON の文字列。null なら項目を消す */
  setArtifactState(
    person: Person,
    id: string,
    key: string,
    value: string | null,
  ): { revision: number } | { error: string } | null {
    if (this.artifactFor(person, id) === null) return null;
    if (key === '' || key.length > LIMITS.stateKey) return { error: `項目の名前は 1〜${LIMITS.stateKey} 文字です` };
    if (value !== null) {
      if (value.length > LIMITS.stateValue) return { error: '値が大きすぎます' };
      try {
        JSON.parse(value);
      } catch {
        return { error: '値は JSON にしてください' };
      }
      const { count, size } = this.artifacts.others(id, key);
      if (count >= LIMITS.stateKeys || size + key.length + value.length > LIMITS.stateTotal) {
        return { error: '状態がいっぱいです。不要な項目を消してください' };
      }
    }
    return { revision: this.artifacts.set(id, key, value) };
  }

  /** アーティファクト全体で、あと書き足せるバイト数（版と記録で共通） */
  private artifactRoom(): number {
    return LIMITS.artifactStorage - this.artifacts.used() - this.records.used();
  }

  // アーティファクトの表（F22）

  /** `request` は表の操作（JSON の文字列）。応答も JSON の文字列 */
  artifactDb(person: Person, id: string, request: string): { value: string } | { error: string } | null {
    if (this.artifactFor(person, id) === null) return null;
    const parsed = appRequest(request);
    if ('error' in parsed) return parsed;
    const result = this.records.run(id, parsed.value, () => this.artifactRoom());
    if ('error' in result) return result;
    if (result.changed) this.artifacts.touch(id);
    return { value: JSON.stringify(result.value) };
  }

  /**
   * 端末の要求が使えるワークスペース。エージェント（`session` と `project`）は、そのセッションで参加しているもの。
   * CLI は、持ち主が使えるもので、依頼か操作の許可が要る
   */
  artifactScope(
    machine: string,
    ask: { session: string | null; project: string | null; workspace: string | null; id: string | null },
  ): { person: Person; workspace: string; by: string } | null {
    const person = this.store.ownerOf(machine);
    if (person === null) return null;
    let workspace: string | null;
    let by = `${machine}/${CLI_PROJECT}`;
    if (ask.session !== null) {
      const address = { machine, project: ask.project ?? '' };
      workspace = this.chatStore.workspaceOf(ask.session);
      if (workspace === null || !this.chatStore.hasMember(workspace, address)) return null;
      by = formatAddress(address);
    } else {
      if (!this.store.mayReach(machine) && !this.store.mayManage(machine)) return null;
      workspace = ask.workspace ?? (ask.id === null ? null : (this.artifacts.find(ask.id)?.workspace ?? null));
    }
    if (workspace === null || !this.sees(person, workspace)) return null;
    // 別のワークスペースのものは、ID を知っていても使えない
    if (ask.id !== null && this.artifacts.find(ask.id)?.workspace !== workspace) return null;
    return { person, workspace, by };
  }

  // ここから下の public は、Worker（ファイルの HTTP と管理画面）が呼ぶ RPC

  /** キーが無効か、失効していれば null */
  async machineOfKey(key: string): Promise<string | null> {
    return this.store.machineByKeyHash(await sha256Hex(key));
  }

  /** 保存の前に使用量を予約する。持ち主（機械を持たない）のほかは、登録済みの送り主だけ */
  async reserveFile(
    uploader: Address,
    name: string,
    size: number,
    person: Person,
  ): Promise<FileRef | 'unknown_project' | 'storage_full'> {
    if (uploader.machine !== OWNER_ADDRESS.machine && !this.isRegistered(uploader)) return 'unknown_project';
    // 確かめと予約の間に await を挟まない（並行する送信で上限を超えさせない）
    if (this.fileStore.used() + size > LIMITS.storage) return 'storage_full';
    const file: FileRef = { id: crypto.randomUUID(), name, size, type: fileType(name) };
    this.fileStore.reserve(file, uploader, Date.now(), person);
    await this.scheduleExpiry();
    return file;
  }

  commitFile(id: string): boolean {
    return this.fileStore.commit(id);
  }

  releaseFile(id: string): void {
    this.fileStore.remove(id);
  }

  file(id: string): StoredFile | null {
    return this.fileStore.find(id, Date.now());
  }

  /** `scope` があれば、その中の発言に添えたファイルだけ（使用量は全体）。範囲がなければ null */
  fileList(person: Person, scope: Scope | null): FileList | null {
    const files = this.fileStore.list(Date.now());
    const used = this.fileStore.used();
    if (scope === null && person === ADMIN) return { files, used };
    const sessions = scope === null ? this.visibleSessions(person) : this.sessionsIn(person, scope);
    if (sessions === null) return null;
    const ids = this.store.fileIdsIn(sessions);
    return { files: files.filter((file) => ids.has(file.id)), used };
  }

  async deleteFile(id: string): Promise<boolean> {
    if (this.fileStore.find(id, Date.now()) === null) return false;
    await this.env.FILES.delete(id);
    this.fileStore.remove(id);
    return true;
  }

  /** 宛先がどのワークスペースにいて、最近何を頼まれたか */
  projectUsage(person: Person, to: Address): ProjectUsage | null {
    if (person !== ADMIN && !this.owns(person, to.machine)) return null;
    this.purge();
    const workspaces = this.chatStore.membershipsOf(to).filter((w) => this.sees(person, w.id));
    const sessions = person === ADMIN ? null : this.visibleSessions(person);
    return { workspaces, recent: this.store.requestsTo(to, RECENT_LIMIT, sessions) };
  }

  overview(person: Person): Overview {
    this.purge();
    const now = Date.now();
    const links = new Map<string, LinkState>();
    const own = this.store.machines().filter((m) => person === ADMIN || m.owner === person);
    const shown = new Set(own.map((m) => m.name));
    const machines = own.map((m): MachineView => {
      const { link, lastSeenAt } = this.linkOf(m, now);
      links.set(m.name, link);
      const changedAt = link === 'offline' ? m.disconnectedAt : m.connectedAt;
      const { name, createdAt, version, reach, keyAt, rotateDays } = m;
      const mine = m.owner === person;
      const ownerName = this.nameOf(m.owner);
      const settings = { name, createdAt, version, reach, keyAt, rotateDays, manage: m.manage, mine, ownerName };
      return { ...settings, lastSeenAt, link, changedAt };
    });
    const registered = this.store.projects().filter((p) => shown.has(p.machine));
    const projects = registered.map((p): ProjectView => {
      const { machine, name, agent, access, description, ...status } = p;
      return {
        address: formatAddress({ machine, project: name }),
        agent,
        access,
        description,
        status: links.get(machine) === 'offline' ? null : status,
      };
    });
    const events = this.store.latestEvents().filter((e) => person === ADMIN || shown.has(e.machine));
    const admin = person === ADMIN;
    const counts = admin ? this.store.counts() : null;
    return { now, machines, projects, events, counts, adminKeys: admin ? this.adminKeys.list() : null };
  }

  /** 追加した機械のキー。名前が使われていれば null。平文は保存しない */
  async addMachine(person: Person, name: string): Promise<string | null> {
    const key = generateKey();
    const hash = await sha256Hex(key);
    return this.store.addMachine(name, hash, Date.now(), person) ? key : null;
  }

  /**
   * キーの再発行（漏れた疑いのとき）。名前・プロジェクト・参加の設定は残す。
   * 漏れたキーで送られたかもしれない未完了の依頼は、取り消す。機械がなければ null
   */
  async reissueKey(person: Person, name: string): Promise<string | null> {
    const key = generateKey();
    const hash = await sha256Hex(key);
    const now = Date.now();
    // 管理者にも再発行させない：他人のキーを受け取ると、その人になりすませる
    if (!this.owns(person, name) || !this.store.replaceKey(name, hash, now)) return null;
    // 失効の閉じ方（常駐が終了する）にしない：login し直せば、動いたまま新しいキーでつながる
    for (const ws of this.sockets(name)) {
      this.disconnected(ws);
      drop(ws, 1008, 'rekeyed');
    }
    this.store.recordEvent(name, 'rekeyed', now);
    for (const request of this.store.deleteOpenRequestsFrom(name)) this.cancel(request.to_machine, request.id);
    return key;
  }

  /** 失効できるのは、持ち主と管理者 */
  mayRevoke(person: Person, name: string): boolean {
    const owner = this.store.ownerOf(name);
    return owner !== null && (person === ADMIN || owner === person);
  }

  /** 端末がなければ false。接続中なら、すぐ伝える */
  setRotateDays(person: Person, name: string, days: number): boolean {
    if (!this.owns(person, name) || !this.store.setRotateDays(name, days)) return false;
    const ws = this.readySocket(name);
    if (ws !== undefined) emit(ws, { type: 'policy', rotateDays: days });
    return true;
  }

  /** セッションの外で、その端末が他の端末へ依頼してよいか。端末がなければ false */
  setManage(person: Person, name: string, manage: boolean): boolean {
    return this.owns(person, name) && this.store.setManage(name, manage);
  }

  // 端末の CLI からのワークスペース操作（F19）

  /** 持ち主がこの端末に許可したことと、持ち主 */
  grants(machine: string): { reach: boolean; manage: boolean; person: Person } {
    const person = this.store.ownerOf(machine) ?? ADMIN;
    return { reach: this.store.mayReach(machine), manage: this.store.mayManage(machine), person };
  }

  /** `detail` でなければ、投稿先を選ぶのに要る分だけ（指示と役割は出さない） */
  workspaceList(person: Person, detail: boolean): WorkspaceInfo[] {
    return this.visibleWorkspaces(person).map((w) => ({
      id: w.id,
      name: w.name,
      ...(detail ? { instructions: w.instructions } : {}),
      members: this.chatStore.members(w.id).map((member) => {
        const { machine: _, project: __, ...rules } = member;
        return { address: formatAddress(member), ...(detail ? rules : {}) };
      }),
      sessions: this.chatStore.sessions(w.id),
    }));
  }

  /** 参加者を足し引きする。ワークスペースがなければ null。足せるのは自分の端末だけで、外すのは自分のもの（管理者は全部） */
  changeMembers(
    person: Person,
    workspaceId: string,
    add: readonly string[],
    remove: readonly string[],
  ): { error: string | null } | null {
    if (!this.sees(person, workspaceId)) return null;
    const mine = (value: string) => this.owns(person, parseAddress(value)?.machine ?? '');
    if (!add.every(mine) || !(person === ADMIN || remove.every(mine))) {
      return { error: '参加させられるのは、自分の端末のプロジェクトだけです' };
    }
    const gone = new Set(remove);
    const current = this.chatStore.members(workspaceId).map(formatAddress);
    return this.setMembers(
      person,
      workspaceId,
      [...current, ...add].filter((address) => !gone.has(address)),
    );
  }

  /** 指定した項目だけを変える。管理者だけ */
  updateWorkspace(person: Person, workspaceId: string, change: { name?: string; instructions?: string }): boolean {
    const found = this.chatStore.workspaces().find((w) => w.id === workspaceId);
    if (person !== ADMIN || found === undefined) return false;
    if (change.name !== undefined) this.chatStore.renameWorkspace(workspaceId, change.name);
    if (change.instructions !== undefined) this.chatStore.setRules(workspaceId, change.instructions, []);
    return true;
  }

  /** 自分の端末の参加者 1 人の振る舞いの、指定した項目だけを変える */
  updateMember(person: Person, workspaceId: string, address: string, change: Partial<MemberRules>): boolean {
    const workspace = this.visibleWorkspaces(person).find((w) => w.id === workspaceId);
    const member = this.chatStore.members(workspaceId).find((m) => formatAddress(m) === address);
    if (workspace === undefined || member === undefined || !this.owns(person, member.machine)) return false;
    this.chatStore.setRules(workspaceId, workspace.instructions, [{ ...member, ...change }]);
    return true;
  }

  setReach(person: Person, name: string, reach: boolean): boolean {
    return this.owns(person, name) && this.store.setReach(name, reach);
  }

  revokeMachine(person: Person, name: string): boolean {
    return this.mayRevoke(person, name) && this.revoke(name);
  }

  private revoke(name: string): boolean {
    if (!this.store.removeMachine(name)) return false;
    // 同じ名前で別の人が作る端末に、参加の登録を引き継がせない
    this.chatStore.removeMachine(name);
    for (const ws of this.sockets(name)) drop(ws, CLOSE_REVOKED, 'revoked');
    this.store.recordEvent(name, 'revoked', Date.now());
    // キーが漏れていた場合に備え、送られた依頼は他の機械宛てでも、処理中でも取り消す
    for (const request of this.store.deleteOpenRequestsFrom(name)) this.cancel(request.to_machine, request.id);
    for (const message of this.store.unfinished(name)) this.finish(message, false, REVOKED);
    return true;
  }

  latestMessages(person: Person, scope: Scope | null): MessageSummary[] | null {
    this.purge();
    const all = person === ADMIN ? null : this.visibleSessions(person);
    const sessions = scope === null ? all : this.sessionsIn(person, scope);
    if (scope !== null && sessions === null) return null;
    return this.store.latest(LIST_LIMIT, sessions);
  }

  private sessionsIn(person: Person, { workspace, session }: Scope): string[] | null {
    if (!this.sees(person, workspace) || !this.chatStore.hasWorkspace(workspace)) return null;
    if (session === null) return this.sessionIds(workspace);
    return this.chatStore.session(workspace, session) === null ? null : [session];
  }

  message(person: Person, id: string): StoredMessage | null {
    const message = this.store.message(id);
    return message !== null && this.canSee(person, message) ? message : null;
  }

  /** 画面に出す形（添付が消えたかどうかを添える） */
  shownMessage(person: Person, id: string): ShownMessage | null {
    const message = this.message(person, id);
    return message === null ? null : this.shown(person, message);
  }

  deleteMessage(id: string): boolean {
    const message = this.store.message(id);
    if (message === null) return false;
    this.store.deleteMessage(id);
    if (message.kind === 'request' && message.state !== 'done') this.cancel(message.to.machine, id);
    return true;
  }

  loginAttempt(ip: string, valid: boolean): LoginResult {
    return this.store.loginAttempt(ip, valid, Date.now());
  }

  nav(person: Person): Nav {
    const visible = this.visibleWorkspaces(person);
    const workspaces = visible.map((w) => ({ ...w, sessions: this.chatStore.sessions(w.id) }));
    const states = this.machineStates(this.store.projects());
    if (person === ADMIN) return { workspaces, machines: states };
    // 自分の端末と、一緒のワークスペースにいる端末だけ
    const shared = new Set(visible.flatMap((w) => this.chatStore.members(w.id).map((m) => m.machine)));
    return { workspaces, machines: states.filter((m) => shared.has(m.name) || this.owns(person, m.name)) };
  }

  /** チャット画面。指定したワークスペースやセッションがなければ null */
  chat(person: Person, workspaceId: string | null, sessionId: string | null): ChatView | null {
    this.purge();
    const workspaces = this.visibleWorkspaces(person);
    if (workspaceId === null) return { workspaces, current: null };
    const workspace = workspaces.find((w) => w.id === workspaceId);
    if (workspace === undefined) return null;
    const thread = sessionId === null ? null : this.thread(person, workspaceId, sessionId);
    if (sessionId !== null && thread === null) return null;
    const projects = this.store.projects();
    return {
      workspaces,
      current: {
        workspace,
        members: this.chatMembers(person, workspaceId, projects),
        // 参加者に足せるのは、自分の端末だけ
        registered: projects
          .filter((p) => this.owns(person, p.machine))
          .map(({ machine, name, agent, access, description }) => ({
            address: formatAddress({ machine, project: name }),
            agent,
            access,
            description,
          })),
        sessions: this.chatStore.sessions(workspaceId),
        thread,
        options: this.store.options(),
        impact: this.impact(sessionId === null ? this.sessionIds(workspaceId) : [sessionId]),
        artifacts: this.artifacts.list(workspaceId),
      },
    };
  }

  /** 画面が 5 秒ごとに読み直す部分 */
  chatLive(person: Person, workspaceId: string, sessionId: string): ChatLiveView | null {
    const thread = this.sees(person, workspaceId) ? this.thread(person, workspaceId, sessionId) : null;
    if (thread === null) return null;
    const projects = this.store.projects();
    const members = this.chatMembers(person, workspaceId, projects);
    return { machines: this.nav(person).machines, members, thread };
  }

  setTalk(person: Person, workspaceId: string, sessionId: string, talk: boolean): boolean {
    if (this.sessionFor(person, workspaceId, sessionId) === null) return false;
    this.chatStore.setTalk(sessionId, talk);
    return true;
  }

  /** 処理中・待ちの 1 件を止める。結果はどの端末にも返さず、画面にだけ残す */
  stop(person: Person, workspaceId: string, sessionId: string, id: string): boolean {
    if (this.sessionFor(person, workspaceId, sessionId) === null) return false;
    const message = this.store.message(id);
    if (message === null || message.session !== sessionId) return false;
    this.abort(message);
    return true;
  }

  /** 未完了を打ち切る。先に終わっていたら、何もしない（画面を読み直せば結果が出ている） */
  private abort(message: StoredMessage): void {
    if (message.state === 'done') return;
    this.store.markDone(message.id, Date.now());
    this.cancel(message.to.machine, message.id);
    this.note(message, false, STOPPED, []);
  }

  // 受信箱（F26）

  /** 端末の受信箱：その端末あての未完了。`project` が null なら全プロジェクト。古い順 */
  inboxOf(machine: string, project: string | null): InboxItem[] {
    return this.store.heldOpen(machine, project, LIST_LIMIT).map((m) => this.inboxItem(m));
  }

  /** 取り出して「対応中」にする。その端末の受信箱にない（終わった・取り消された）なら null */
  inboxTake(machine: string, id: string): InboxItem | null {
    const message = this.openHeld(machine, id);
    if (message === null) return null;
    this.store.markRunning(id, machine, Date.now());
    return this.inboxItem({ ...message, state: 'running' });
  }

  /** 結果を返して終える。送り主へは、ふつうの返信になる */
  inboxDone(
    machine: string,
    id: string,
    result: { ok: boolean; body: string; files: readonly string[] },
  ): { error: string | null } | null {
    const message = this.openHeld(machine, id);
    if (message === null) return null;
    const { ok, body } = result;
    if (body.trim() === '') return { error: '結果を書いてください' };
    if (utf8Length(body) > LIMITS.body) return { error: tooLarge('返信の本文').message };
    const ids = [...new Set(result.files)];
    if (ids.length > LIMITS.files) return { error: `添付は ${LIMITS.files} 個までです` };
    const files = this.attached(machine, ids);
    if (files.length !== ids.length) return { error: '添付したファイルがハブにありません。添え直してください' };
    const rules = message.session === null ? null : this.chatStore.rulesFor(message.session, message.to);
    if (files.length > 0 && rules !== null && !rules.attach) return { error: 'この依頼の返信には、添付できません' };
    this.finish(message, ok, body, files);
    return { error: null };
  }

  private openHeld(machine: string, id: string): StoredMessage | null {
    const message = this.store.isHeld(id) ? this.store.message(id) : null;
    return message === null || message.to.machine !== machine || message.state === 'done' ? null : message;
  }

  private inboxItem(message: StoredMessage): InboxItem {
    const fromScreen = message.from.machine === OWNER_ADDRESS.machine;
    const access = this.store
      .projects()
      .find((p) => p.machine === message.to.machine && p.name === message.to.project)?.access;
    const workspace = message.session === null ? null : this.chatStore.workspaceOf(message.session);
    const rules = message.session === null ? null : this.chatStore.rulesFor(message.session, message.to);
    return {
      id: message.id,
      to: formatAddress(message.to),
      from: fromScreen ? `${this.nameOf(message.person)}（画面）` : formatAddress(message.from),
      // 端末の持ち主と違う人からの依頼なら、その名前
      person: this.requester(message),
      state: message.state === 'running' ? 'running' : 'queued',
      createdAt: message.createdAt,
      body: message.body,
      files: message.files,
      session: message.session,
      workspace:
        workspace === null ? null : (this.chatStore.workspaces().find((w) => w.id === workspace)?.name ?? null),
      instructions: rules?.common ?? '',
      role: rules?.role ?? '',
      // `read` で登録したプロジェクトは、設定がなくても読み取りのみ。対話中のエージェントには OS の制限がない
      readOnly: (rules?.readOnly ?? false) || access !== 'write',
    };
  }

  /** 画面の受信箱の一覧。見えるものだけ */
  inboxPage(person: Person, scope: Scope | null): InboxRow[] | null {
    const sessions = scope === null ? null : this.sessionsIn(person, scope);
    if (scope !== null && sessions === null) return null;
    const rows: InboxRow[] = [];
    for (const m of this.store.heldAll()) {
      if (sessions === null ? !this.canSee(person, m) : m.session === null || !sessions.includes(m.session)) continue;
      const status =
        m.state !== 'done'
          ? m.state
          : m.reply?.body === STOPPED
            ? 'cancelled'
            : m.reply?.ok === false
              ? 'failed'
              : 'done';
      const from = this.labelOf(person, m, m.from);
      const to = formatAddress(m.to);
      rows.push({ id: m.id, from, to, excerpt: m.body.slice(0, 120), createdAt: m.createdAt, status });
      if (rows.length === LIST_LIMIT) break;
    }
    return rows;
  }

  /** 画面からの取り消し */
  inboxCancel(person: Person, id: string): boolean {
    const message = this.store.isHeld(id) ? this.store.message(id) : null;
    if (message === null || !this.canSee(person, message)) return false;
    this.abort(message);
    return true;
  }

  async deleteSession(workspaceId: string, sessionId: string): Promise<boolean> {
    if (this.chatStore.session(workspaceId, sessionId) === null) return false;
    this.chatStore.deleteSession(sessionId);
    await this.discard([sessionId]);
    return true;
  }

  async deleteWorkspace(workspaceId: string): Promise<boolean> {
    if (!this.chatStore.hasWorkspace(workspaceId)) return false;
    const sessions = this.sessionIds(workspaceId);
    this.chatStore.deleteWorkspace(workspaceId);
    this.people.removeWorkspace(workspaceId);
    for (const { id } of this.artifacts.list(workspaceId)) this.records.remove(id);
    this.artifacts.removeWorkspace(workspaceId);
    await this.discard(sessions);
    return true;
  }

  createWorkspace(name: string): string {
    const id = crypto.randomUUID();
    this.chatStore.createWorkspace(id, name);
    return id;
  }

  renameWorkspace(workspaceId: string, name: string): boolean {
    if (!this.chatStore.hasWorkspace(workspaceId)) return false;
    this.chatStore.renameWorkspace(workspaceId, name);
    return true;
  }

  /** 参加者でない宛先の分は無視する。ワークスペースがなければ false */
  /** 全員への指示は管理者、端末ごとの振る舞いはその端末の持ち主が変える。ほかの分は無視する */
  setRules(person: Person, workspaceId: string, instructions: string, rules: Record<string, MemberRules>): boolean {
    const workspace = this.visibleWorkspaces(person).find((w) => w.id === workspaceId);
    if (workspace === undefined) return false;
    const members = this.chatStore.members(workspaceId).flatMap((member) => {
      const given = this.owns(person, member.machine) ? rules[formatAddress(member)] : undefined;
      return given === undefined ? [] : [{ ...member, ...given }];
    });
    this.chatStore.setRules(workspaceId, person === ADMIN ? instructions : workspace.instructions, members);
    return true;
  }

  /** 参加者でない宛先の分は無視する。セッションがなければ false */
  setSessionModels(
    person: Person,
    workspaceId: string,
    sessionId: string,
    choices: Record<string, ModelChoice>,
  ): boolean {
    if (this.sessionFor(person, workspaceId, sessionId) === null) return false;
    for (const member of this.chatStore.members(workspaceId)) {
      const choice = this.owns(person, member.machine) ? choices[formatAddress(member)] : undefined;
      if (choice !== undefined) this.chatStore.setSessionModel(sessionId, member, choice);
    }
    return true;
  }

  renameSession(person: Person, workspaceId: string, sessionId: string, title: string): boolean {
    if (this.sessionFor(person, workspaceId, sessionId) === null) return false;
    this.chatStore.renameSession(sessionId, title);
    return true;
  }

  /** ワークスペースがなければ null。登録のない宛先は、すでに参加者なら残せる */
  setMembers(person: Person, workspaceId: string, addresses: readonly string[]): { error: string | null } | null {
    if (!this.sees(person, workspaceId) || !this.chatStore.hasWorkspace(workspaceId)) return null;
    // 他人の端末の参加は、そのまま残す。管理者だけは、外せる（足せはしない）
    const submitted = new Set(addresses);
    const others = this.chatStore
      .members(workspaceId)
      .filter((m) => !this.owns(person, m.machine) && (person !== ADMIN || submitted.has(formatAddress(m))));
    const members: Address[] = others.map(({ machine, project }) => ({ machine, project }));
    for (const value of addresses) {
      if (!this.owns(person, parseAddress(value)?.machine ?? '') && parseAddress(value) !== null) {
        if (members.some((m) => formatAddress(m) === value)) continue;
        return { error: '参加させられるのは、自分の端末のプロジェクトだけです' };
      }
      const address = parseAddress(value);
      if (address === null || !(this.store.hasProject(address) || this.chatStore.hasMember(workspaceId, address))) {
        return { error: unknownPeer(value).message };
      }
      members.push(address);
    }
    this.chatStore.setMembers(workspaceId, members);
    return { error: null };
  }

  /** `title` が空なら名前なし。名前のないセッションがもうあれば、それを返す（空のまま増やさない） */
  createSession(person: Person, workspaceId: string, title: string): string | null {
    if (!this.sees(person, workspaceId) || !this.chatStore.hasWorkspace(workspaceId)) return null;
    const empty = title === '' ? this.chatStore.untitled(workspaceId) : null;
    if (empty !== null) return empty;
    const id = crypto.randomUUID();
    this.chatStore.createSession(id, workspaceId, title);
    return id;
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
    if (this.sessionFor(person, workspaceId, sessionId) === null) return null;
    const ids = [...new Set(fileIds)];
    // 断るときも、上げ終えた添付は画面に残す
    const files = this.attached(OWNER_ADDRESS.machine, ids.slice(0, LIMITS.files), person);
    const refuse = (error: string) => ({ error, files });
    const choose = 'ワークスペースの参加者から宛先を選んでください';
    const recipients = [...new Set(to)];
    if (recipients.length === 0) return refuse(choose);
    if (recipients.length > LIMITS.recipients) return refuse(`宛先は ${LIMITS.recipients} 件までです`);
    const addresses: Address[] = [];
    for (const value of recipients) {
      const address = parseAddress(value);
      if (address === null || !this.chatStore.hasMember(workspaceId, address)) return refuse(choose);
      if (!this.store.hasProject(address)) return refuse(unknownPeer(value).message);
      const full = this.full(address, later);
      if (full !== null) return refuse(`${value}：${full.message}`);
      addresses.push(address);
    }
    if (body.trim() === '') return refuse('指示を入力してください');
    if (utf8Length(body) > LIMITS.body) return refuse(tooLarge('本文').message);
    if (ids.length > LIMITS.files) return refuse(`添付は ${LIMITS.files} 個までです`);
    if (files.length !== ids.length) return refuse('添付したファイルが見つかりません。添付し直してください');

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
        files,
        person,
      }),
    );
    this.chatStore.nameIfUntitled(sessionId, titleFrom(body));
    // 配るときに「ほかの宛先」を読むので、全部を保管してから配る
    for (const request of requests) this.store.insert(request);
    if (later) for (const request of requests) this.store.hold(request.id);
    for (const request of requests) this.push(request);
    return { error: null, files };
  }

  // 配達の規則（docs/protocol.md）

  private onRegister(
    ws: WebSocket,
    machine: string,
    projects: readonly ProjectInfo[],
    active: readonly string[],
  ): void {
    this.store.replaceProjects(machine, projects);
    // 片付けで生まれる自分宛ての返信を、下の配達と二重に送らない
    ws.serializeAttachment({ machine, state: 'new' } satisfies Attachment);
    emit(ws, { type: 'welcome', machine, rotateDays: this.store.rotateDays(machine) });

    const names = new Set([CLI_PROJECT, ...projects.map((p) => p.name)]);
    const held = new Set(active);
    for (const message of this.store.unfinished(machine)) {
      // 受信箱で対応中のものは、常駐は持っていない
      if (message.state === 'running' && !held.has(message.id) && !this.store.isHeld(message.id)) {
        this.finish(message, false, LOST);
      } else if (!names.has(message.to.project)) this.finish(message, false, UNREGISTERED);
    }

    // 切れている間に消した・止めた依頼を、常駐に捨てさせる
    for (const id of active) {
      const state = this.store.message(id)?.state;
      if (state === undefined || state === 'done') emit(ws, { type: 'cancel', id });
    }

    ws.serializeAttachment({ machine, state: 'ready' } satisfies Attachment);
    for (const message of this.store.unfinished(machine)) {
      if (message.state === 'queued' && !this.store.isHeld(message.id)) this.deliver(ws, message);
    }
    this.purge();
  }

  private onSend(ws: WebSocket, machine: string, frame: SendFrame): void {
    const request = this.accept(machine, frame);
    if ('code' in request) {
      emit(ws, { type: 'error', ref: frame.ref, ...request });
      return;
    }
    this.store.insert(request);
    if (frame.later === true) this.store.hold(request.id);
    if (frame.session !== null) this.chatStore.nameIfUntitled(frame.session, titleFrom(frame.body));
    emit(ws, { type: 'sent', ref: frame.ref, id: request.id });
    this.push(request);
  }

  /** 宛先が受けられる数を超えるなら、断る理由 */
  private full(to: Address, later: boolean): Rejection | null {
    if (later) return this.store.heldCount(to) >= LIMITS.held ? BOX_FULL : null;
    return this.store.pendingCount(to) >= LIMITS.pending ? BUSY : null;
  }

  /** 送ってよければ保管する依頼、だめなら断る理由 */
  private accept(machine: string, frame: SendFrame): StoredMessage | Rejection {
    // 送り主の機械はキーから決まる。申告はプロジェクト名だけ
    const from: Address = { machine, project: frame.from };
    if (!this.isRegistered(from)) {
      return {
        code: 'unknown_project',
        message: `送り主のプロジェクト ${frame.from} は、ハブに登録されていません`,
      };
    }
    const to = parseAddress(frame.to);
    if (to !== null && formatAddress(to) === formatAddress(from)) {
      return { code: 'self_send', message: '自分自身には送れません。別の宛先を指定してください' };
    }
    if (to === null || !this.store.hasProject(to)) return unknownPeer(frame.to);
    if (utf8Length(frame.body) > LIMITS.body) return tooLarge('本文');
    const ids = [...new Set(frame.files)];
    const files = this.attached(machine, ids);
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
        if (workspace === null || !this.sees(this.store.ownerOf(machine) ?? ADMIN, workspace)) return NO_SESSION;
        if (!this.chatStore.hasMember(workspace, to)) return NOT_MEMBER;
        session = frame.session;
      }
    } else {
      if (frame.session !== null) return { code: 'not_allowed', message: 'セッションを指定できるのは CLI だけです' };
      const cause = frame.cause === null ? null : this.store.message(frame.cause);
      if (cause === null || formatAddress(cause.to) !== formatAddress(from)) {
        return { code: 'bad_cause', message: 'いま処理しているメッセージがないため、送れません' };
      }
      hop = cause.hop + 1;
      root = cause.root;
      session = cause.session;
    }
    // キーが 1 本漏れても、他の端末を動かせないように。セッションの中のエージェントは、下の会話の許可が決める
    const agentInSession = session !== null && from.project !== CLI_PROJECT;
    if (!agentInSession && to.machine !== machine && !this.store.mayReach(machine)) return NO_REACH;
    // 持ち主の違う端末どうしは、共有しているセッションの中でだけ
    if (session === null && this.store.ownerOf(machine) !== this.store.ownerOf(to.machine)) return NO_CROSS;
    if (agentInSession && session !== null) {
      const workspace = this.chatStore.workspaceOf(session);
      if (workspace === null || !this.chatStore.hasMember(workspace, from)) return NOT_JOINED;
      const peers = this.talkPeers(session, from);
      if (peers === null) return NOT_ALLOWED;
      if (!peers.includes(formatAddress(to))) return NOT_MEMBER;
    }
    if (hop > LIMITS.hop) {
      return { code: 'hop_limit', message: `依頼の連鎖が深さの上限（${LIMITS.hop}）を超えます` };
    }
    if (this.store.chainRequestCount(root) >= LIMITS.chain) {
      return { code: 'chain_limit', message: `1 つの連鎖の依頼は ${LIMITS.chain} 件までです` };
    }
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
      files,
      person: '',
    };
  }

  private onDone(ws: WebSocket, machine: string, frame: Extract<ClientFrame, { type: 'done' }>): void {
    const message = this.store.message(frame.id);
    // 済み・知らない ID・他の機械宛ては、何も変えずに done-ok（再送を止める）
    if (message !== null && message.to.machine === machine && message.state !== 'done') {
      // 本文が残るのは、依頼の返信と、セッションの返信への回答
      const stored = message.kind === 'request' || message.session !== null;
      if (stored && utf8Length(frame.body) > LIMITS.body) {
        emit(ws, { type: 'error', ref: null, ...tooLarge('返信の本文') });
        return;
      }
      // 知らない・消えた添付は落とす（回答は失わない）
      const files = this.attached(machine, [...new Set(frame.files)]);
      this.finish(message, frame.ok, frame.body, files);
      if (message.kind === 'reply' && message.session !== null && (frame.body !== '' || files.length > 0)) {
        this.note(message, frame.ok, frame.body, files);
      }
      if (frame.ok && message.session !== null) this.forward(message, message.session, frame.body, files);
    }
    emit(ws, { type: 'done-ok', id: frame.id });
    this.purge();
  }

  /** `done` にする。依頼なら返信を作って配る（返信への返信はない） */
  private finish(message: StoredMessage, ok: boolean, body: string, files: FileRef[] = []): void {
    const now = Date.now();
    this.store.markDone(message.id, now);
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
      state: this.isRegistered(message.from) ? 'queued' : 'done',
      createdAt: now,
      session: message.session,
      cause: null,
      files,
      // 画面の指示への返信は、指示した人あて
      person: message.person,
    };
    this.store.insert(reply);
    if (reply.state === 'queued') this.push(reply);
  }

  /** 返信を受けた側の回答は誰にも配らず、セッションに `@owner` 宛ての発言として残す */
  private note(received: StoredMessage, ok: boolean, body: string, files: FileRef[]): void {
    this.store.insert({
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
      person: this.store.message(received.root)?.person ?? '',
    });
  }

  /** 会話を許可しているセッションで、`self` が話しかけてよい相手。許可がなければ null */
  private talkPeers(session: string, self: Address): string[] | null {
    const workspace = this.chatStore.talkingWorkspace(session);
    // 参加から外れた宛先は、処理の途中でも、もう話しかけられない
    if (workspace === null || !this.chatStore.hasMember(workspace, self)) return null;
    const own = formatAddress(self);
    return this.chatStore
      .members(workspace)
      .filter((member) => this.store.hasProject(member))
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
    const skip = this.store.sentWhile(answered.id).add(formatAddress(from));
    if (answered.kind === 'request') skip.add(formatAddress(answered.from));
    const refused: string[] = [];
    const hop = answered.hop + 1;
    for (const name of names) {
      const to = skip.has(name) ? null : parseAddress(name);
      // 登録のない名前は、ただの文
      if (to === null || !this.store.hasProject(to)) continue;
      const why = !peers.includes(name)
        ? 'ワークスペースの参加者ではありません'
        : hop > LIMITS.hop
          ? `受け渡しが上限（${LIMITS.hop} 段）を超えます`
          : this.store.chainRequestCount(answered.root) >= LIMITS.chain
            ? `この指示から始まる依頼が、上限（${LIMITS.chain} 件）に達しました`
            : this.store.pendingCount(to) >= LIMITS.pending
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
        files,
        person: '',
      };
      this.store.insert(request);
      this.push(request);
    }
    if (refused.length > 0) {
      this.note(answered, false, `（sympathy）次の相手には届けていません。\n\n${refused.join('\n')}`, []);
    }
  }

  private sessionIds(workspaceId: string): string[] {
    return this.chatStore.sessions(workspaceId).map((s) => s.id);
  }

  private impact(sessions: readonly string[]): Impact {
    return {
      messages: this.store.countIn(sessions),
      open: this.store.openIn(sessions).length,
      files: this.store.fileIdsIn(sessions).size,
    };
  }

  /** セッションの発言を消し、処理中は止め、そこだけで使っていたファイルを消す */
  private async discard(sessions: readonly string[]): Promise<void> {
    const attached = this.store.fileIdsIn(sessions);
    for (const open of this.store.openIn(sessions)) this.cancel(open.to.machine, open.id);
    this.store.deleteSessions(sessions);
    const used = this.store.referencedFileIds();
    const orphans = [...attached].filter((id) => !used.has(id));
    if (orphans.length === 0) return;
    await this.env.FILES.delete(orphans);
    for (const id of orphans) this.fileStore.remove(id);
  }

  /** `ids` のうち、その機械（画面は空）が送って、まだあるもの。画面の分は、`person` が上げたもの */
  private attached(machine: string, ids: readonly string[], person: Person = ADMIN): FileRef[] {
    const now = Date.now();
    const files: FileRef[] = [];
    for (const id of ids) {
      const file = this.fileStore.find(id, now);
      if (file === null || file.uploader.machine !== machine) continue;
      if (machine === OWNER_ADDRESS.machine && file.person !== person) continue;
      files.push({ id, name: file.name, size: file.size, type: file.type });
    }
    return files;
  }

  private shown(viewer: Person, message: StoredMessage): ShownMessage {
    const now = Date.now();
    return {
      ...message,
      later: message.kind === 'request' && this.store.isHeld(message.id),
      files: message.files.map((f) => ({ ...f, deleted: this.fileStore.find(f.id, now) === null })),
      fromLabel: this.labelOf(viewer, message, message.from),
      toLabel: this.labelOf(viewer, message, message.to),
      mine: message.from.machine === OWNER_ADDRESS.machine && message.person === viewer,
    };
  }

  /** 画面の人は「あなた」か名前、端末の CLI は持ち主を添える */
  private labelOf(viewer: Person, message: StoredMessage, address: Address): string {
    if (address.machine === OWNER_ADDRESS.machine)
      return message.person === viewer ? 'あなた' : this.nameOf(message.person);
    const text = formatAddress(address);
    if (address.project !== CLI_PROJECT) return text;
    const owner = this.store.ownerOf(address.machine);
    return owner === null || owner === viewer ? text : `${text}（${this.nameOf(owner)}）`;
  }

  private async scheduleExpiry(): Promise<void> {
    const at = this.fileStore.nextExpiry();
    if (at === null) return;
    const current = await this.ctx.storage.getAlarm();
    if (current === null || at < current) await this.ctx.storage.setAlarm(at);
  }

  /** ハブが閉じた接続（置き換え・失効）は、閉じるときに記録している */
  private disconnected(ws: WebSocket): void {
    const { machine, state } = attachmentOf(ws);
    if (state === 'closed') return;
    ws.serializeAttachment({ machine, state: 'closed' } satisfies Attachment);
    // 次の接続がもうあれば、この機械は切れていない
    if (this.sockets(machine).some((other) => other !== ws)) return;
    const now = Date.now();
    this.store.markDisconnected(machine, now, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? null);
    this.store.recordEvent(machine, 'disconnected', now);
  }

  /** 接続していなければ何もしない。次の register で配る */
  private push(message: StoredMessage): void {
    if (this.store.isHeld(message.id)) return;
    const ws = this.readySocket(message.to.machine);
    if (ws !== undefined) this.deliver(ws, message);
  }

  private deliver(ws: WebSocket, message: StoredMessage): void {
    // 画面からの指示は、同じ指示の宛先が複数ありうる。履歴は、指示の全部より前から取る
    const fromOwner = message.from.machine === OWNER_ADDRESS.machine;
    const anchor = fromOwner ? message.root : message.id;
    const history: HistoryEntry[] =
      message.session === null ? [] : fitHistory(this.store.historyBefore(message.session, anchor, message.to));
    const also = fromOwner ? this.store.alsoSentTo(message.root, message.id) : [];
    const talk =
      message.session === null ? null : (this.talkPeers(message.session, message.to)?.slice(0, LIMITS.talk) ?? []);
    const rules = message.session === null ? null : this.chatStore.rulesFor(message.session, message.to);
    const wire = toWire(message, this.requester(message));
    emit(ws, { type: 'deliver', message: wire, history, also, talk, rules });
  }

  /** 受ける端末の持ち主と違う人が、画面か CLI から頼んだときの、その人の名前 */
  private requester(message: StoredMessage): string | null {
    if (message.kind !== 'request') return null;
    const fromScreen = message.from.machine === OWNER_ADDRESS.machine;
    if (!fromScreen && message.from.project !== CLI_PROJECT) return null;
    const person = fromScreen ? message.person : this.store.ownerOf(message.from.machine);
    return person === null || person === this.store.ownerOf(message.to.machine) ? null : this.nameOf(person);
  }

  private thread(viewer: Person, workspaceId: string, sessionId: string): ChatThread | null {
    const session = this.chatStore.session(workspaceId, sessionId);
    if (session === null) return null;
    const messages = this.store.sessionMessages(sessionId, LIST_LIMIT + 1);
    const older = messages.length > LIST_LIMIT;
    return {
      session,
      messages: (older ? messages.slice(1) : messages).map((m) => this.shown(viewer, m)),
      pending: this.pending(sessionId),
      models: this.chatStore.sessionModels(sessionId),
      files: this.sessionFiles(sessionId),
      older,
    };
  }

  private sessionFiles(sessionId: string): StoredFile[] {
    const ids = this.store.fileIdsIn([sessionId]);
    return ids.size === 0 ? [] : this.fileStore.list(Date.now()).filter((file) => ids.has(file.id));
  }

  private pending(sessionId: string): Pending[] {
    const open = this.store.openIn([sessionId]);
    if (open.length === 0) return [];
    const now = Date.now();
    const projects = new Map(
      this.store.projects().map((p) => [formatAddress({ machine: p.machine, project: p.name }), p]),
    );
    const links = new Map(this.store.machines().map((m) => [m.name, this.linkOf(m, now).link]));
    return open.map(({ id, to, running, startedAt }) => {
      const address = formatAddress(to);
      // 受信箱は、端末の接続と関係なく待つ
      if (this.store.isHeld(id)) {
        return { id, address, phase: running ? 'taken' : 'held', activity: null, seconds: null };
      }
      const link = links.get(to.machine) ?? 'offline';
      let phase: Pending['phase'] = running ? 'running' : 'waiting';
      if (link === 'offline') phase = running ? 'interrupted' : 'offline';
      else if (link === 'stale') phase = 'silent';
      return {
        id,
        address,
        phase,
        activity: phase === 'running' ? (projects.get(address)?.activity ?? null) : null,
        seconds: phase === 'running' && startedAt !== null ? Math.max(0, Math.floor((now - startedAt) / 1000)) : null,
      };
    });
  }

  private machineStates(projects: readonly ProjectRow[]): MachineState[] {
    const now = Date.now();
    const busy = new Set(projects.filter((p) => p.running).map((p) => p.machine));
    return this.store.machines().map((m) => {
      const { link } = this.linkOf(m, now);
      // 切断した機械の状態は古い
      return { name: m.name, link, busy: link !== 'offline' && busy.has(m.name) };
    });
  }

  private chatMembers(person: Person, workspaceId: string, projects: readonly ProjectRow[]): ChatMember[] {
    const now = Date.now();
    const registered = new Map(projects.map((p) => [formatAddress({ machine: p.machine, project: p.name }), p]));
    const machines = new Map(this.store.machines().map((m) => [m.name, m]));
    return this.chatStore.members(workspaceId).map((member) => {
      const address = formatAddress(member);
      const { role, readOnly, attach, model, effort } = member;
      const rules = { role, readOnly, attach, model, effort };
      const project = registered.get(address);
      const machine = machines.get(member.machine);
      const mine = machine?.owner === person;
      const ownerName = machine === undefined ? '' : this.nameOf(machine.owner);
      if (project === undefined || machine === undefined) {
        const gone = {
          address,
          link: 'unregistered' as const,
          busy: false,
          error: null,
          description: '',
          access: null,
        };
        return { ...gone, rules, mine, ownerName };
      }
      const { link } = this.linkOf(machine, now);
      const current = link === 'offline' ? null : project;
      const { description, access } = project;
      const busy = current?.running ?? false;
      return { address, link, busy, error: current?.error ?? null, description, access, rules, mine, ownerName };
    });
  }

  private linkOf(m: MachineRow, now: number): { link: LinkState; lastSeenAt: number | null } {
    const ws = this.readySocket(m.name);
    if (ws === undefined) return { link: 'offline', lastSeenAt: m.lastSeenAt };
    // ping の自動応答の時刻なので、休止を解かずに分かる
    const lastSeenAt = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? m.connectedAt;
    return { link: now - (lastSeenAt ?? now) > STALE_MS ? 'stale' : 'online', lastSeenAt };
  }

  /** 接続していない宛先には、次の register で `active` を見て送る */
  private cancel(machine: string, id: string): void {
    const ws = this.readySocket(machine);
    if (ws !== undefined) emit(ws, { type: 'cancel', id });
  }

  private readySocket(machine: string): WebSocket | undefined {
    return this.sockets(machine).find((ws) => attachmentOf(ws).state === 'ready');
  }

  private isRegistered(address: Address): boolean {
    return address.project === CLI_PROJECT ? this.store.hasMachine(address.machine) : this.store.hasProject(address);
  }

  private sockets(machine?: string): WebSocket[] {
    return this.ctx
      .getWebSockets(machine)
      .filter((ws) => ws.readyState === WebSocket.OPEN && attachmentOf(ws).state !== 'closed');
  }

  /** その端末の持ち主に見える宛先：自分の端末と、一緒のワークスペースにいるもの */
  private peers(machine: string): Peer[] {
    const person = this.store.ownerOf(machine) ?? ADMIN;
    const shared = new Set(
      this.visibleWorkspaces(person).flatMap((w) => this.chatStore.members(w.id).map(formatAddress)),
    );
    const online = new Set(
      this.sockets()
        .map(attachmentOf)
        .filter((a) => a.state === 'ready')
        .map((a) => a.machine),
    );
    return this.store
      .projects()
      .filter((p) => person === ADMIN || this.owns(person, p.machine) || shared.has(`${p.machine}/${p.name}`))
      .map((p) => ({
        address: formatAddress({ machine: p.machine, project: p.name }),
        agent: p.agent,
        access: p.access,
        description: p.description,
        online: online.has(p.machine),
      }));
  }

  private purge(): void {
    this.store.purgeDone(Date.now() - RETENTION_MS);
  }
}
