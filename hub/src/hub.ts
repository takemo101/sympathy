// ハブの Durable Object。Worker が呼ぶ RPC と WebSocket の入口をここに置き、実装は hub-*.ts に分ける。
// 部品の組み立ては hub-parts.ts
import { DurableObject } from 'cloudflare:workers';
import { parseClientFrame } from '../../shared/frames.ts';
import { type Address, CLOSE_BAD_FRAME, PING, PONG } from '../../shared/protocol.ts';
import type { MemberRules, ModelChoice } from './chat.ts';
import type { Env } from './env.ts';
import type { HubArtifacts } from './hub-artifacts.ts';
import { attachmentOf, drop, emit } from './hub-connections.ts';
import type { HubInbox } from './hub-inbox.ts';
import { createParts } from './hub-parts.ts';
import type { Scope, ScopeRequest } from './hub-types.ts';
import type { Person } from './people.ts';

export class Hub extends DurableObject<Env> {
  private readonly parts: ReturnType<typeof createParts>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.parts = createParts(ctx, env.FILES);
    // 生存確認で休止を解かない
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  /** 常駐プログラムの接続。キーが無効なら upgrade しない */
  override async fetch(request: Request): Promise<Response> {
    return this.parts.connections.accept(request);
  }

  override webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): void {
    const { machine, state } = attachmentOf(ws);
    if (state === 'closed') return;
    const frame = typeof data === 'string' ? parseClientFrame(data) : null;
    if (frame === null) {
      emit(ws, { type: 'error', ref: null, code: 'bad_frame', message: 'フレームの形が正しくありません' });
      this.parts.connections.disconnected(ws);
      drop(ws, CLOSE_BAD_FRAME, 'bad frame');
      return;
    }
    switch (frame.type) {
      case 'register':
        this.parts.machineStore.setVersion(machine, frame.version);
        this.parts.delivery.onRegister(ws, machine, frame.projects, frame.active);
        break;
      case 'status':
        this.parts.machineStore.setStatus(machine, frame.projects);
        break;
      case 'options':
        this.parts.machineStore.setOptions(machine, frame.project, frame.options);
        break;
      case 'send':
        this.parts.sending.onSend(ws, machine, frame);
        break;
      case 'peers':
        emit(ws, { type: 'peers', ref: frame.ref, peers: this.parts.machines.peers(machine) });
        break;
      case 'start':
        this.parts.messageStore.markRunning(frame.id, machine, Date.now());
        break;
      case 'rotate':
        this.parts.machineStore.setNextKey(machine, frame.hash);
        emit(ws, { type: 'rotated' });
        break;
      case 'done':
        this.parts.delivery.onDone(ws, machine, frame);
        break;
    }
  }

  /** 常駐から閉じたときに、close の応答をすぐ返す（返さないと、相手は切断を待ち続ける） */
  override webSocketClose(ws: WebSocket): void {
    this.parts.connections.disconnected(ws);
    ws.close(1000, 'closed');
  }

  override webSocketError(ws: WebSocket): void {
    this.parts.connections.disconnected(ws);
  }

  /** 期限の切れたファイルを、R2 と一覧から消す */
  override async alarm(): Promise<void> {
    await this.parts.files.expire();
  }

  // ここから下の public は、Worker（端末とファイルの HTTP、管理画面）が呼ぶ RPC

  // ファイル

  mayDownload(person: Person, id: string) {
    return this.parts.files.mayDownload(person, id);
  }

  mayFetch(machine: string, id: string) {
    return this.parts.files.mayFetch(machine, id);
  }

  async reserveFile(uploader: Address, name: string, size: number, person: Person) {
    return this.parts.files.reserveFile(uploader, name, size, person);
  }

  commitFile(id: string) {
    return this.parts.fileStore.commit(id);
  }

  releaseFile(id: string) {
    this.parts.fileStore.remove(id);
  }

  file(id: string) {
    return this.parts.fileStore.find(id, Date.now());
  }

  fileList(person: Person, scope: Scope | null) {
    return this.parts.files.fileList(person, scope);
  }

  async deleteFile(id: string) {
    return this.parts.files.deleteFile(id);
  }

  // 共有ファイル（F31）

  sharedList(person: Person, workspace: string) {
    return this.parts.shared.list(person, workspace);
  }

  sharedVersions(person: Person, workspace: string, name: string) {
    return this.parts.shared.versions(person, workspace, name);
  }

  async saveSharedByPerson(person: Person, workspace: string, name: string, fileId: string, base: number | null) {
    return this.parts.shared.saveByPerson(person, workspace, name, fileId, base);
  }

  async saveSharedByMachine(machine: string, ask: ScopeRequest, name: string, fileId: string, base: number | null) {
    return this.parts.shared.saveByMachine(machine, ask, name, fileId, base);
  }

  async deleteShared(person: Person, workspace: string, name: string) {
    return this.parts.shared.delete(person, workspace, name);
  }

  // 人と招待（F20）と、管理者の鍵（F24）

  /** 招待されて参加している人の名前。そうでなければ null */
  memberName(email: string) {
    return this.parts.peopleStore.name(email);
  }

  peopleList() {
    return this.parts.people.peopleList();
  }

  async createAdminKey(name: string) {
    return this.parts.people.createAdminKey(name);
  }

  removeAdminKey(id: string) {
    this.parts.adminKeys.remove(id);
  }

  async useAdminKey(key: string) {
    return this.parts.people.useAdminKey(key);
  }

  async createInvite(workspaces: readonly string[]) {
    return this.parts.people.createInvite(workspaces);
  }

  async inviteOf(secret: string) {
    return this.parts.people.inviteOf(secret);
  }

  async claimInvite(secret: string, email: string, name: string) {
    return this.parts.people.claimInvite(secret, email, name);
  }

  approveInvite(id: string) {
    return this.parts.people.approveInvite(id);
  }

  removeInvite(id: string) {
    this.parts.peopleStore.removeInvite(id);
  }

  setPersonWorkspaces(email: string, workspaces: readonly string[]) {
    return this.parts.people.setPersonWorkspaces(email, workspaces);
  }

  removePerson(email: string) {
    return this.parts.people.removePerson(email);
  }

  loginAttempt(ip: string, valid: boolean) {
    return this.parts.loginStore.attempt(ip, valid, Date.now());
  }

  // 共有アーティファクト（F21・F22）

  artifactList(person: Person, workspace: string) {
    return this.parts.artifacts.artifactList(person, workspace);
  }

  artifactPage(person: Person, id: string) {
    return this.parts.artifacts.artifactPage(person, id);
  }

  artifactWorkspace(person: Person, id: string) {
    return this.parts.artifacts.artifactWorkspace(person, id);
  }

  artifactSource(person: Person, id: string) {
    return this.parts.artifacts.artifactSource(person, id);
  }

  reportArtifactError(person: Person, id: string, version: unknown, text: unknown) {
    return this.parts.artifacts.reportArtifactError(person, id, version, text);
  }

  artifactErrors(person: Person, id: string) {
    return this.parts.artifacts.artifactErrors(person, id);
  }

  artifactPresence(person: Person, id: string, client: unknown, value: unknown) {
    return this.parts.artifacts.artifactPresence(person, id, client, value);
  }

  sendFromArtifact(person: Person, id: string, request: Parameters<HubArtifacts['sendFromArtifact']>[2]) {
    return this.parts.artifacts.sendFromArtifact(person, id, request);
  }

  artifactHtml(person: Person, id: string, version: number | null) {
    return this.parts.artifacts.artifactHtml(person, id, version);
  }

  artifactFrame(person: Person, id: string, version: number | null) {
    return this.parts.artifacts.artifactFrame(person, id, version);
  }

  setArtifactNetwork(person: Person, id: string, version: number | null) {
    return this.parts.artifacts.setArtifactNetwork(person, id, version);
  }

  publishArtifact(input: Parameters<HubArtifacts['publishArtifact']>[0]) {
    return this.parts.artifacts.publishArtifact(input);
  }

  messageHtml(person: Person, id: string, n: number) {
    return this.parts.artifacts.messageHtml(person, id, n);
  }

  deleteArtifact(person: Person, id: string) {
    return this.parts.artifacts.deleteArtifact(person, id);
  }

  artifactState(person: Person, id: string, since: number | null) {
    return this.parts.artifacts.artifactState(person, id, since);
  }

  setArtifactState(person: Person, id: string, key: string, value: string | null) {
    return this.parts.artifacts.setArtifactState(person, id, key, value);
  }

  artifactDb(person: Person, id: string, request: string) {
    return this.parts.artifacts.artifactDb(person, id, request);
  }

  artifactScope(machine: string, ask: Parameters<HubArtifacts['artifactScope']>[1]) {
    return this.parts.artifacts.artifactScope(machine, ask);
  }

  deviceScope(machine: string, ask: ScopeRequest) {
    return this.parts.visibility.deviceScope(machine, ask);
  }

  // 端末

  async machineOfKey(key: string) {
    return this.parts.connections.machineOfKey(key);
  }

  async addMachine(person: Person, name: string) {
    return this.parts.machines.addMachine(person, name);
  }

  async reissueKey(person: Person, name: string) {
    return this.parts.machines.reissueKey(person, name);
  }

  mayRevoke(person: Person, name: string) {
    return this.parts.machines.mayRevoke(person, name);
  }

  setRotateDays(person: Person, name: string, days: number) {
    return this.parts.machines.setRotateDays(person, name, days);
  }

  setManage(person: Person, name: string, manage: boolean) {
    return this.parts.machines.setManage(person, name, manage);
  }

  setReach(person: Person, name: string, reach: boolean) {
    return this.parts.machines.setReach(person, name, reach);
  }

  grants(machine: string) {
    return this.parts.machines.grants(machine);
  }

  revokeMachine(person: Person, name: string) {
    return this.parts.machines.revokeMachine(person, name);
  }

  // ワークスペースとセッション

  workspaceList(person: Person, detail: boolean) {
    return this.parts.workspaces.workspaceList(person, detail);
  }

  changeMembers(person: Person, workspaceId: string, add: readonly string[], remove: readonly string[]) {
    return this.parts.workspaces.changeMembers(person, workspaceId, add, remove);
  }

  updateWorkspace(person: Person, workspaceId: string, change: { name?: string; instructions?: string }) {
    return this.parts.workspaces.updateWorkspace(person, workspaceId, change);
  }

  updateMember(person: Person, workspaceId: string, address: string, change: Partial<MemberRules>) {
    return this.parts.workspaces.updateMember(person, workspaceId, address, change);
  }

  setTalk(person: Person, workspaceId: string, sessionId: string, talk: boolean) {
    return this.parts.workspaces.setTalk(person, workspaceId, sessionId, talk);
  }

  stop(person: Person, workspaceId: string, sessionId: string, id: string) {
    return this.parts.workspaces.stop(person, workspaceId, sessionId, id);
  }

  async deleteSession(workspaceId: string, sessionId: string) {
    return this.parts.workspaces.deleteSession(workspaceId, sessionId);
  }

  async deleteWorkspace(workspaceId: string) {
    return this.parts.workspaces.deleteWorkspace(workspaceId);
  }

  createWorkspace(name: string) {
    return this.parts.workspaces.createWorkspace(name);
  }

  renameWorkspace(workspaceId: string, name: string) {
    return this.parts.workspaces.renameWorkspace(workspaceId, name);
  }

  setRules(person: Person, workspaceId: string, instructions: string, rules: Record<string, MemberRules>) {
    return this.parts.workspaces.setRules(person, workspaceId, instructions, rules);
  }

  setSessionModels(person: Person, workspaceId: string, sessionId: string, choices: Record<string, ModelChoice>) {
    return this.parts.workspaces.setSessionModels(person, workspaceId, sessionId, choices);
  }

  renameSession(person: Person, workspaceId: string, sessionId: string, title: string) {
    return this.parts.workspaces.renameSession(person, workspaceId, sessionId, title);
  }

  setMembers(person: Person, workspaceId: string, addresses: readonly string[]) {
    return this.parts.workspaces.setMembers(person, workspaceId, addresses);
  }

  createSession(person: Person, workspaceId: string, title: string) {
    return this.parts.workspaces.createSession(person, workspaceId, title);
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
    return this.parts.sending.sendAsOwner(person, workspaceId, sessionId, to, body, fileIds, later);
  }

  // 受信箱（F26）

  inboxOf(machine: string, project: string | null) {
    return this.parts.inbox.inboxOf(machine, project);
  }

  inboxTake(machine: string, id: string) {
    return this.parts.inbox.inboxTake(machine, id);
  }

  inboxDone(machine: string, id: string, result: Parameters<HubInbox['inboxDone']>[2]) {
    return this.parts.inbox.inboxDone(machine, id, result);
  }

  inboxPage(person: Person, scope: Scope | null) {
    return this.parts.inbox.inboxPage(person, scope);
  }

  inboxCancel(person: Person, id: string) {
    return this.parts.inbox.inboxCancel(person, id);
  }

  // 画面の読み出し

  projectUsage(person: Person, to: Address) {
    return this.parts.screens.projectUsage(person, to);
  }

  overview(person: Person) {
    return this.parts.screens.overview(person);
  }

  latestMessages(person: Person, scope: Scope | null) {
    return this.parts.screens.latestMessages(person, scope);
  }

  message(person: Person, id: string) {
    return this.parts.visibility.visibleMessage(person, id);
  }

  shownMessage(person: Person, id: string) {
    return this.parts.screens.shownMessage(person, id);
  }

  deleteMessage(id: string) {
    return this.parts.delivery.deleteMessage(id);
  }

  nav(person: Person) {
    return this.parts.screens.nav(person);
  }

  chat(person: Person, workspaceId: string | null, sessionId: string | null) {
    return this.parts.screens.chat(person, workspaceId, sessionId);
  }

  chatLive(person: Person, workspaceId: string, sessionId: string) {
    return this.parts.screens.chatLive(person, workspaceId, sessionId);
  }
}
