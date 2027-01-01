// 人と招待（F20）、管理者の鍵（F24。画面の経路は管理者だけが呼ぶ）
import type { AdminKeys } from './admin-keys.ts';
import { ADMIN_KEY_PREFIX } from './admin-keys.ts';
import type { ChatStore, Workspace } from './chat.ts';
import type { HubConnections } from './hub-connections.ts';
import type { HubDelivery } from './hub-delivery.ts';
import type { HubMachines } from './hub-machines.ts';
import type { HubVisibility } from './hub-visibility.ts';
import type { Invite, Member as Joined, PeopleStore } from './people.ts';
import { generateKey, sha256Hex } from './secret.ts';
import type { MachineStore } from './store-machines.ts';
import type { MessageStore } from './store-messages.ts';

const LEFT = '参加が取り消されたため、処理しません。';
/** 招待リンクの期限 */
const INVITE_MS = 7 * 24 * 60 * 60 * 1000;

interface Deps {
  readonly peopleStore: PeopleStore;
  readonly adminKeys: AdminKeys;
  readonly machineStore: MachineStore;
  readonly messageStore: MessageStore;
  readonly chatStore: ChatStore;
  readonly visibility: HubVisibility;
  readonly connections: HubConnections;
  readonly delivery: HubDelivery;
  readonly machines: HubMachines;
}

export class HubPeople {
  private readonly peopleStore: PeopleStore;
  private readonly adminKeys: AdminKeys;
  private readonly machineStore: MachineStore;
  private readonly messageStore: MessageStore;
  private readonly chatStore: ChatStore;
  private readonly visibility: HubVisibility;
  private readonly connections: HubConnections;
  private readonly delivery: HubDelivery;
  private readonly machines: HubMachines;

  constructor(deps: Deps) {
    this.peopleStore = deps.peopleStore;
    this.adminKeys = deps.adminKeys;
    this.machineStore = deps.machineStore;
    this.messageStore = deps.messageStore;
    this.chatStore = deps.chatStore;
    this.visibility = deps.visibility;
    this.connections = deps.connections;
    this.delivery = deps.delivery;
    this.machines = deps.machines;
  }

  peopleList(): { people: Joined[]; invites: Invite[]; workspaces: Workspace[] } {
    return {
      people: this.peopleStore.list(),
      invites: this.peopleStore.invites(Date.now()),
      workspaces: this.chatStore.workspaces(),
    };
  }

  /** 作った鍵を返す。平文は保存しない */
  async createAdminKey(name: string): Promise<string> {
    const key = `${ADMIN_KEY_PREFIX}${generateKey()}`;
    this.adminKeys.add(await sha256Hex(key), name, Date.now());
    return key;
  }

  async useAdminKey(key: string): Promise<boolean> {
    return this.adminKeys.use(await sha256Hex(key), Date.now());
  }

  /** 招待リンクの秘密を返す。保存するのはハッシュだけ */
  async createInvite(workspaces: readonly string[]): Promise<string> {
    const secret = generateKey();
    const id = await sha256Hex(secret);
    const existing = workspaces.filter((w) => this.chatStore.hasWorkspace(w));
    this.peopleStore.createInvite(id, existing, Date.now() + INVITE_MS);
    return secret;
  }

  async inviteOf(secret: string): Promise<Invite | null> {
    const id = await sha256Hex(secret);
    return this.peopleStore.invite(id, Date.now());
  }

  async claimInvite(secret: string, email: string, name: string): Promise<boolean> {
    const id = await sha256Hex(secret);
    return this.peopleStore.invite(id, Date.now()) !== null && this.peopleStore.claim(id, email, name);
  }

  /** 管理者の承認。申し込みがなければ false */
  approveInvite(id: string): boolean {
    const invite = this.peopleStore.invite(id, Date.now());
    if (invite?.claim == null) return false;
    this.peopleStore.add(invite.claim.email, invite.claim.name, invite.workspaces);
    this.peopleStore.removeInvite(id);
    return true;
  }

  /** 使えるワークスペースを置き換える。外したところからは、その人の端末を抜き、依頼を取り消す */
  setPersonWorkspaces(email: string, workspaces: readonly string[]): boolean {
    if (this.peopleStore.name(email) === null) return false;
    const next = new Set(workspaces.filter((w) => this.chatStore.hasWorkspace(w)));
    for (const workspace of this.peopleStore.workspacesOf(email)) {
      if (!next.has(workspace)) this.leave(email, workspace);
    }
    this.peopleStore.setWorkspaces(email, [...next]);
    return true;
  }

  /** 招待を外す。その人の端末は失効にする */
  removePerson(email: string): boolean {
    if (this.peopleStore.name(email) === null) return false;
    for (const workspace of this.peopleStore.workspacesOf(email)) this.leave(email, workspace);
    for (const m of this.machineStore.machines()) if (m.owner === email) this.machines.revoke(m.name);
    this.peopleStore.remove(email);
    return true;
  }

  private leave(email: string, workspace: string): void {
    // その人が頼んだ・その人の端末が処理する依頼は、続けさせない
    for (const { id } of this.messageStore.openIn(this.visibility.sessionIds(workspace))) {
      const message = this.messageStore.message(id);
      if (message === null) continue;
      // その人が始めた受け渡し（起点がその人か、その人の端末）も、止める
      const root = this.messageStore.message(message.root);
      const theirs = [message, ...(root === null ? [] : [root])].some(
        (m) =>
          m.person === email ||
          this.visibility.owns(email, m.to.machine) ||
          this.visibility.owns(email, m.from.machine),
      );
      if (!theirs) continue;
      this.messageStore.markDone(id, Date.now());
      this.connections.cancel(message.to.machine, id);
      this.delivery.note(message, false, LEFT, []);
    }
    for (const member of this.chatStore.members(workspace)) {
      if (this.visibility.owns(email, member.machine)) this.chatStore.removeMember(workspace, member);
    }
  }
}
