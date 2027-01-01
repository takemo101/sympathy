// ワークスペースとセッションの作成・変更・削除（画面と、端末の CLI の F19）
import { type Address, parseAddress } from '../../shared/protocol.ts';
import type { ArtifactDb } from './artifact-db.ts';
import type { ArtifactStore } from './artifacts.ts';
import type { ChatStore, MemberRules, ModelChoice } from './chat.ts';
import type { HubConnections } from './hub-connections.ts';
import { type HubDelivery, unknownPeer } from './hub-delivery.ts';
import type { HubFiles } from './hub-files.ts';
import type { WorkspaceInfo } from './hub-types.ts';
import type { HubVisibility } from './hub-visibility.ts';
import { ADMIN, type PeopleStore, type Person } from './people.ts';
import type { SharedStore } from './shared-files.ts';
import type { MachineStore } from './store-machines.ts';
import type { MessageStore } from './store-messages.ts';
import { formatAddress } from './store-types.ts';

interface Deps {
  readonly machineStore: MachineStore;
  readonly messageStore: MessageStore;
  readonly chatStore: ChatStore;
  readonly peopleStore: PeopleStore;
  readonly artifactStore: ArtifactStore;
  readonly records: ArtifactDb;
  readonly sharedStore: SharedStore;
  readonly visibility: HubVisibility;
  readonly files: HubFiles;
  readonly connections: HubConnections;
  readonly delivery: HubDelivery;
}

export class HubWorkspaces {
  private readonly machineStore: MachineStore;
  private readonly messageStore: MessageStore;
  private readonly chatStore: ChatStore;
  private readonly peopleStore: PeopleStore;
  private readonly artifactStore: ArtifactStore;
  private readonly records: ArtifactDb;
  private readonly sharedStore: SharedStore;
  private readonly visibility: HubVisibility;
  private readonly files: HubFiles;
  private readonly connections: HubConnections;
  private readonly delivery: HubDelivery;

  constructor(deps: Deps) {
    this.machineStore = deps.machineStore;
    this.messageStore = deps.messageStore;
    this.chatStore = deps.chatStore;
    this.peopleStore = deps.peopleStore;
    this.artifactStore = deps.artifactStore;
    this.records = deps.records;
    this.sharedStore = deps.sharedStore;
    this.visibility = deps.visibility;
    this.files = deps.files;
    this.connections = deps.connections;
    this.delivery = deps.delivery;
  }

  /** `detail` でなければ、投稿先を選ぶのに要る分だけ（指示と役割は出さない） */
  workspaceList(person: Person, detail: boolean): WorkspaceInfo[] {
    return this.visibility.visibleWorkspaces(person).map((w) => ({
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
    if (!this.visibility.sees(person, workspaceId)) return null;
    const mine = (value: string) => this.visibility.owns(person, parseAddress(value)?.machine ?? '');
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
    const workspace = this.visibility.visibleWorkspaces(person).find((w) => w.id === workspaceId);
    const member = this.chatStore.members(workspaceId).find((m) => formatAddress(m) === address);
    if (workspace === undefined || member === undefined || !this.visibility.owns(person, member.machine)) return false;
    this.chatStore.setRules(workspaceId, workspace.instructions, [{ ...member, ...change }]);
    return true;
  }

  setTalk(person: Person, workspaceId: string, sessionId: string, talk: boolean): boolean {
    if (this.visibility.sessionFor(person, workspaceId, sessionId) === null) return false;
    this.chatStore.setTalk(sessionId, talk);
    return true;
  }

  /** 処理中・待ちの 1 件を止める。結果はどの端末にも返さず、画面にだけ残す */
  stop(person: Person, workspaceId: string, sessionId: string, id: string): boolean {
    if (this.visibility.sessionFor(person, workspaceId, sessionId) === null) return false;
    const message = this.messageStore.message(id);
    if (message === null || message.session !== sessionId) return false;
    this.delivery.abort(message);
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
    const sessions = this.visibility.sessionIds(workspaceId);
    this.chatStore.deleteWorkspace(workspaceId);
    this.peopleStore.removeWorkspace(workspaceId);
    for (const { id } of this.artifactStore.list(workspaceId)) this.records.remove(id);
    this.artifactStore.removeWorkspace(workspaceId);
    const shared = this.sharedStore.removeWorkspace(workspaceId);
    await this.discard(sessions);
    await this.files.discardFiles(shared);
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
    const workspace = this.visibility.visibleWorkspaces(person).find((w) => w.id === workspaceId);
    if (workspace === undefined) return false;
    const members = this.chatStore.members(workspaceId).flatMap((member) => {
      const given = this.visibility.owns(person, member.machine) ? rules[formatAddress(member)] : undefined;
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
    if (this.visibility.sessionFor(person, workspaceId, sessionId) === null) return false;
    for (const member of this.chatStore.members(workspaceId)) {
      const choice = this.visibility.owns(person, member.machine) ? choices[formatAddress(member)] : undefined;
      if (choice !== undefined) this.chatStore.setSessionModel(sessionId, member, choice);
    }
    return true;
  }

  renameSession(person: Person, workspaceId: string, sessionId: string, title: string): boolean {
    if (this.visibility.sessionFor(person, workspaceId, sessionId) === null) return false;
    this.chatStore.renameSession(sessionId, title);
    return true;
  }

  /** ワークスペースがなければ null。登録のない宛先は、すでに参加者なら残せる */
  setMembers(person: Person, workspaceId: string, addresses: readonly string[]): { error: string | null } | null {
    if (!this.visibility.sees(person, workspaceId) || !this.chatStore.hasWorkspace(workspaceId)) return null;
    // 他人の端末の参加は、そのまま残す。管理者だけは、外せる（足せはしない）
    const submitted = new Set(addresses);
    const others = this.chatStore
      .members(workspaceId)
      .filter((m) => !this.visibility.owns(person, m.machine) && (person !== ADMIN || submitted.has(formatAddress(m))));
    const members: Address[] = others.map(({ machine, project }) => ({ machine, project }));
    for (const value of addresses) {
      if (!this.visibility.owns(person, parseAddress(value)?.machine ?? '') && parseAddress(value) !== null) {
        if (members.some((m) => formatAddress(m) === value)) continue;
        return { error: '参加させられるのは、自分の端末のプロジェクトだけです' };
      }
      const address = parseAddress(value);
      if (
        address === null ||
        !(this.machineStore.hasProject(address) || this.chatStore.hasMember(workspaceId, address))
      ) {
        return { error: unknownPeer(value).message };
      }
      members.push(address);
    }
    this.chatStore.setMembers(workspaceId, members);
    return { error: null };
  }

  /** `title` が空なら名前なし。名前のないセッションがもうあれば、それを返す（空のまま増やさない） */
  createSession(person: Person, workspaceId: string, title: string): string | null {
    if (!this.visibility.sees(person, workspaceId) || !this.chatStore.hasWorkspace(workspaceId)) return null;
    const empty = title === '' ? this.chatStore.untitled(workspaceId) : null;
    if (empty !== null) return empty;
    const id = crypto.randomUUID();
    this.chatStore.createSession(id, workspaceId, title);
    return id;
  }

  /** セッションの発言を消し、処理中は止め、そこだけで使っていた添付を消す（共有ファイルは残す） */
  private async discard(sessions: readonly string[]): Promise<void> {
    const attached = this.messageStore.fileIdsIn(sessions);
    for (const open of this.messageStore.openIn(sessions)) this.connections.cancel(open.to.machine, open.id);
    this.messageStore.deleteSessions(sessions);
    const used = this.messageStore.referencedFileIds();
    await this.files.discardFiles(
      [...attached].filter((id) => !used.has(id) && this.sharedStore.workspaceOf(id) === null),
    );
  }
}
