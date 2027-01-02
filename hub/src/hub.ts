// ハブの Durable Object。Worker が呼ぶ RPC と WebSocket の入口をここに置き、実装は hub-*.ts に分ける。
// SQLite の保管と在席は、ここで一度だけ作って渡す
import { DurableObject } from 'cloudflare:workers';
import { parseClientFrame } from '../../shared/frames.ts';
import { type Address, CLOSE_BAD_FRAME, PING, PONG } from '../../shared/protocol.ts';
import type { AdminKeys } from './admin-keys.ts';
import type { MemberRules, ModelChoice } from './chat.ts';
import type { Env } from './env.ts';
import type { FileStore } from './files.ts';
import { HubArtifacts } from './hub-artifacts.ts';
import { attachmentOf, drop, emit, HubConnections } from './hub-connections.ts';
import { HubDelivery } from './hub-delivery.ts';
import { HubFiles } from './hub-files.ts';
import { HubInbox } from './hub-inbox.ts';
import { HubMachines } from './hub-machines.ts';
import { HubPeople } from './hub-people.ts';
import { HubScreens } from './hub-screens.ts';
import { HubSending } from './hub-sending.ts';
import { HubShared } from './hub-shared.ts';
import type { Scope, ScopeRequest } from './hub-types.ts';
import { HubVisibility } from './hub-visibility.ts';
import { HubWorkspaces } from './hub-workspaces.ts';
import type { PeopleStore, Person } from './people.ts';
import { Presence } from './presence.ts';
import type { LoginStore } from './store-login.ts';
import type { MachineStore } from './store-machines.ts';
import type { MessageStore } from './store-messages.ts';
import { createStores } from './stores.ts';

export class Hub extends DurableObject<Env> {
  private readonly machineStore: MachineStore;
  private readonly messageStore: MessageStore;
  private readonly fileStore: FileStore;
  private readonly peopleStore: PeopleStore;
  private readonly adminKeys: AdminKeys;
  private readonly loginStore: LoginStore;

  private readonly visibility: HubVisibility;
  private readonly connections: HubConnections;
  private readonly files: HubFiles;
  private readonly delivery: HubDelivery;
  private readonly sending: HubSending;
  private readonly machines: HubMachines;
  private readonly people: HubPeople;
  private readonly workspaces: HubWorkspaces;
  private readonly artifacts: HubArtifacts;
  private readonly shared: HubShared;
  private readonly inbox: HubInbox;
  private readonly screens: HubScreens;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const stores = createStores(ctx.storage.sql);
    this.machineStore = stores.machineStore;
    this.messageStore = stores.messageStore;
    this.fileStore = stores.fileStore;
    this.peopleStore = stores.peopleStore;
    this.adminKeys = stores.adminKeys;
    this.loginStore = stores.loginStore;

    const { machineStore, messageStore, chatStore, fileStore, peopleStore, artifactStore, records, adminKeys } = stores;
    const { sharedStore } = stores;
    const bucket = env.FILES;
    const visibility = new HubVisibility({ machineStore, messageStore, chatStore, peopleStore });
    const connections = new HubConnections({ ctx, machineStore });
    const files = new HubFiles({
      storage: ctx.storage,
      bucket,
      fileStore,
      sharedStore,
      machineStore,
      messageStore,
      visibility,
    });
    const shared = new HubShared({ chatStore, messageStore, fileStore, sharedStore, visibility, files });
    const delivery = new HubDelivery({ machineStore, messageStore, chatStore, visibility, connections, files, shared });
    const sending = new HubSending({ machineStore, messageStore, chatStore, visibility, files, shared, delivery });
    const machines = new HubMachines({ machineStore, messageStore, chatStore, visibility, connections, delivery });
    const workspaces = new HubWorkspaces({
      machineStore,
      messageStore,
      chatStore,
      peopleStore,
      artifactStore,
      sharedStore,
      files,
      visibility,
      connections,
      delivery,
    });
    this.visibility = visibility;
    this.connections = connections;
    this.files = files;
    this.shared = shared;
    this.delivery = delivery;
    this.sending = sending;
    this.machines = machines;
    this.workspaces = workspaces;
    this.people = new HubPeople({
      peopleStore,
      adminKeys,
      machineStore,
      messageStore,
      chatStore,
      visibility,
      delivery,
      machines,
    });
    this.artifacts = new HubArtifacts({
      machineStore,
      chatStore,
      artifactStore,
      records,
      presence: new Presence(),
      visibility,
      workspaces,
      sending,
    });
    this.inbox = new HubInbox({ machineStore, messageStore, chatStore, visibility, files, delivery });
    this.screens = new HubScreens({
      sharedStore,
      machineStore,
      messageStore,
      chatStore,
      fileStore,
      artifactStore,
      adminKeys,
      visibility,
      connections,
      files,
    });
    // 生存確認で休止を解かない
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  /** 常駐プログラムの接続。キーが無効なら upgrade しない */
  override async fetch(request: Request): Promise<Response> {
    return this.connections.accept(request);
  }

  override webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): void {
    const { machine, state } = attachmentOf(ws);
    if (state === 'closed') return;
    const frame = typeof data === 'string' ? parseClientFrame(data) : null;
    if (frame === null) {
      emit(ws, { type: 'error', ref: null, code: 'bad_frame', message: 'フレームの形が正しくありません' });
      this.connections.disconnected(ws);
      drop(ws, CLOSE_BAD_FRAME, 'bad frame');
      return;
    }
    switch (frame.type) {
      case 'register':
        this.machineStore.setVersion(machine, frame.version);
        this.delivery.onRegister(ws, machine, frame.projects, frame.active);
        break;
      case 'status':
        this.machineStore.setStatus(machine, frame.projects);
        break;
      case 'options':
        this.machineStore.setOptions(machine, frame.project, frame.options);
        break;
      case 'send':
        this.sending.onSend(ws, machine, frame);
        break;
      case 'peers':
        emit(ws, { type: 'peers', ref: frame.ref, peers: this.machines.peers(machine) });
        break;
      case 'start':
        this.messageStore.markRunning(frame.id, machine, Date.now());
        break;
      case 'rotate':
        this.machineStore.setNextKey(machine, frame.hash);
        emit(ws, { type: 'rotated' });
        break;
      case 'done':
        this.delivery.onDone(ws, machine, frame);
        break;
    }
  }

  /** 常駐から閉じたときに、close の応答をすぐ返す（返さないと、相手は切断を待ち続ける） */
  override webSocketClose(ws: WebSocket): void {
    this.connections.disconnected(ws);
    ws.close(1000, 'closed');
  }

  override webSocketError(ws: WebSocket): void {
    this.connections.disconnected(ws);
  }

  /** 期限の切れたファイルを、R2 と一覧から消す */
  override async alarm(): Promise<void> {
    await this.files.expire();
  }

  // ここから下の public は、Worker（端末とファイルの HTTP、管理画面）が呼ぶ RPC

  // ファイル

  mayDownload(person: Person, id: string) {
    return this.files.mayDownload(person, id);
  }

  mayFetch(machine: string, id: string) {
    return this.files.mayFetch(machine, id);
  }

  async reserveFile(uploader: Address, name: string, size: number, person: Person) {
    return this.files.reserveFile(uploader, name, size, person);
  }

  commitFile(id: string) {
    return this.fileStore.commit(id);
  }

  releaseFile(id: string) {
    this.fileStore.remove(id);
  }

  file(id: string) {
    return this.fileStore.find(id, Date.now());
  }

  fileList(person: Person, scope: Scope | null) {
    return this.files.fileList(person, scope);
  }

  async deleteFile(id: string) {
    return this.files.deleteFile(id);
  }

  // 共有ファイル（F31）

  sharedList(person: Person, workspace: string) {
    return this.shared.list(person, workspace);
  }

  sharedVersions(person: Person, workspace: string, name: string) {
    return this.shared.versions(person, workspace, name);
  }

  async saveSharedByPerson(person: Person, workspace: string, name: string, fileId: string, base: number | null) {
    return this.shared.saveByPerson(person, workspace, name, fileId, base);
  }

  async saveSharedByMachine(machine: string, ask: ScopeRequest, name: string, fileId: string, base: number | null) {
    return this.shared.saveByMachine(machine, this.visibility.deviceScope(machine, ask), name, fileId, base);
  }

  async deleteShared(person: Person, workspace: string, name: string) {
    return this.shared.delete(person, workspace, name);
  }

  // 人と招待（F20）と、管理者の鍵（F24）

  /** 招待されて参加している人の名前。そうでなければ null */
  memberName(email: string) {
    return this.peopleStore.name(email);
  }

  peopleList() {
    return this.people.peopleList();
  }

  async createAdminKey(name: string) {
    return this.people.createAdminKey(name);
  }

  removeAdminKey(id: string) {
    this.adminKeys.remove(id);
  }

  async useAdminKey(key: string) {
    return this.people.useAdminKey(key);
  }

  async createInvite(workspaces: readonly string[]) {
    return this.people.createInvite(workspaces);
  }

  async inviteOf(secret: string) {
    return this.people.inviteOf(secret);
  }

  async claimInvite(secret: string, email: string, name: string) {
    return this.people.claimInvite(secret, email, name);
  }

  approveInvite(id: string) {
    return this.people.approveInvite(id);
  }

  removeInvite(id: string) {
    this.peopleStore.removeInvite(id);
  }

  setPersonWorkspaces(email: string, workspaces: readonly string[]) {
    return this.people.setPersonWorkspaces(email, workspaces);
  }

  removePerson(email: string) {
    return this.people.removePerson(email);
  }

  loginAttempt(ip: string, valid: boolean) {
    return this.loginStore.attempt(ip, valid, Date.now());
  }

  // 共有アーティファクト（F21・F22）

  artifactList(person: Person, workspace: string) {
    return this.artifacts.artifactList(person, workspace);
  }

  artifactPage(person: Person, id: string) {
    return this.artifacts.artifactPage(person, id);
  }

  artifactWorkspace(person: Person, id: string) {
    return this.artifacts.artifactWorkspace(person, id);
  }

  artifactSource(person: Person, id: string) {
    return this.artifacts.artifactSource(person, id);
  }

  reportArtifactError(person: Person, id: string, version: unknown, text: unknown) {
    return this.artifacts.reportArtifactError(person, id, version, text);
  }

  artifactErrors(person: Person, id: string) {
    return this.artifacts.artifactErrors(person, id);
  }

  artifactPresence(person: Person, id: string, client: unknown, value: unknown) {
    return this.artifacts.artifactPresence(person, id, client, value);
  }

  sendFromArtifact(person: Person, id: string, request: Parameters<HubArtifacts['sendFromArtifact']>[2]) {
    return this.artifacts.sendFromArtifact(person, id, request);
  }

  artifactHtml(person: Person, id: string, version: number | null) {
    return this.artifacts.artifactHtml(person, id, version);
  }

  artifactFrame(person: Person, id: string, version: number | null) {
    return this.artifacts.artifactFrame(person, id, version);
  }

  setArtifactNetwork(person: Person, id: string, version: number | null) {
    return this.artifacts.setArtifactNetwork(person, id, version);
  }

  publishArtifact(input: Parameters<HubArtifacts['publishArtifact']>[0]) {
    return this.artifacts.publishArtifact(input);
  }

  messageHtml(person: Person, id: string, n: number) {
    return this.artifacts.messageHtml(person, id, n);
  }

  deleteArtifact(person: Person, id: string) {
    return this.artifacts.deleteArtifact(person, id);
  }

  artifactState(person: Person, id: string, since: number | null) {
    return this.artifacts.artifactState(person, id, since);
  }

  setArtifactState(person: Person, id: string, key: string, value: string | null) {
    return this.artifacts.setArtifactState(person, id, key, value);
  }

  artifactDb(person: Person, id: string, request: string) {
    return this.artifacts.artifactDb(person, id, request);
  }

  artifactScope(machine: string, ask: Parameters<HubArtifacts['artifactScope']>[1]) {
    return this.artifacts.artifactScope(machine, ask);
  }

  deviceScope(machine: string, ask: ScopeRequest) {
    return this.visibility.deviceScope(machine, ask);
  }

  // 端末

  async machineOfKey(key: string) {
    return this.connections.machineOfKey(key);
  }

  async addMachine(person: Person, name: string) {
    return this.machines.addMachine(person, name);
  }

  async reissueKey(person: Person, name: string) {
    return this.machines.reissueKey(person, name);
  }

  mayRevoke(person: Person, name: string) {
    return this.machines.mayRevoke(person, name);
  }

  setRotateDays(person: Person, name: string, days: number) {
    return this.machines.setRotateDays(person, name, days);
  }

  setManage(person: Person, name: string, manage: boolean) {
    return this.machines.setManage(person, name, manage);
  }

  setReach(person: Person, name: string, reach: boolean) {
    return this.machines.setReach(person, name, reach);
  }

  grants(machine: string) {
    return this.machines.grants(machine);
  }

  revokeMachine(person: Person, name: string) {
    return this.machines.revokeMachine(person, name);
  }

  // ワークスペースとセッション

  workspaceList(person: Person, detail: boolean) {
    return this.workspaces.workspaceList(person, detail);
  }

  changeMembers(person: Person, workspaceId: string, add: readonly string[], remove: readonly string[]) {
    return this.workspaces.changeMembers(person, workspaceId, add, remove);
  }

  updateWorkspace(person: Person, workspaceId: string, change: { name?: string; instructions?: string }) {
    return this.workspaces.updateWorkspace(person, workspaceId, change);
  }

  updateMember(person: Person, workspaceId: string, address: string, change: Partial<MemberRules>) {
    return this.workspaces.updateMember(person, workspaceId, address, change);
  }

  setTalk(person: Person, workspaceId: string, sessionId: string, talk: boolean) {
    return this.workspaces.setTalk(person, workspaceId, sessionId, talk);
  }

  stop(person: Person, workspaceId: string, sessionId: string, id: string) {
    return this.workspaces.stop(person, workspaceId, sessionId, id);
  }

  async deleteSession(workspaceId: string, sessionId: string) {
    return this.workspaces.deleteSession(workspaceId, sessionId);
  }

  async deleteWorkspace(workspaceId: string) {
    return this.workspaces.deleteWorkspace(workspaceId);
  }

  createWorkspace(name: string) {
    return this.workspaces.createWorkspace(name);
  }

  renameWorkspace(workspaceId: string, name: string) {
    return this.workspaces.renameWorkspace(workspaceId, name);
  }

  setRules(person: Person, workspaceId: string, instructions: string, rules: Record<string, MemberRules>) {
    return this.workspaces.setRules(person, workspaceId, instructions, rules);
  }

  setSessionModels(person: Person, workspaceId: string, sessionId: string, choices: Record<string, ModelChoice>) {
    return this.workspaces.setSessionModels(person, workspaceId, sessionId, choices);
  }

  renameSession(person: Person, workspaceId: string, sessionId: string, title: string) {
    return this.workspaces.renameSession(person, workspaceId, sessionId, title);
  }

  setMembers(person: Person, workspaceId: string, addresses: readonly string[]) {
    return this.workspaces.setMembers(person, workspaceId, addresses);
  }

  createSession(person: Person, workspaceId: string, title: string) {
    return this.workspaces.createSession(person, workspaceId, title);
  }

  sendAsOwner(
    person: Person,
    workspaceId: string,
    sessionId: string,
    to: readonly string[],
    body: string,
    fileIds: readonly string[],
    later = false,
  ) {
    return this.sending.sendAsOwner(person, workspaceId, sessionId, to, body, fileIds, later);
  }

  // 受信箱（F26）

  inboxOf(machine: string, project: string | null) {
    return this.inbox.inboxOf(machine, project);
  }

  inboxTake(machine: string, id: string) {
    return this.inbox.inboxTake(machine, id);
  }

  inboxDone(machine: string, id: string, result: Parameters<HubInbox['inboxDone']>[2]) {
    return this.inbox.inboxDone(machine, id, result);
  }

  inboxPage(person: Person, scope: Scope | null) {
    return this.inbox.inboxPage(person, scope);
  }

  inboxCancel(person: Person, id: string) {
    return this.inbox.inboxCancel(person, id);
  }

  // 画面の読み出し

  projectUsage(person: Person, to: Address) {
    return this.screens.projectUsage(person, to);
  }

  overview(person: Person) {
    return this.screens.overview(person);
  }

  latestMessages(person: Person, scope: Scope | null) {
    return this.screens.latestMessages(person, scope);
  }

  message(person: Person, id: string) {
    return this.visibility.visibleMessage(person, id);
  }

  shownMessage(person: Person, id: string) {
    return this.screens.shownMessage(person, id);
  }

  deleteMessage(id: string) {
    return this.delivery.deleteMessage(id);
  }

  nav(person: Person) {
    return this.screens.nav(person);
  }

  chat(person: Person, workspaceId: string | null, sessionId: string | null) {
    return this.screens.chat(person, workspaceId, sessionId);
  }

  chatLive(person: Person, workspaceId: string, sessionId: string) {
    return this.screens.chatLive(person, workspaceId, sessionId);
  }
}
