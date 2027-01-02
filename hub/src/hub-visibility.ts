// 誰が何を使えるか（F20）と、見ている人への呼び方。管理者はすべて。招待された人は、招待されたワークスペースと自分の端末
import { type Address, CLI_PROJECT } from '../../shared/protocol.ts';
import type { ChatStore, Session, Workspace } from './chat.ts';
import type { DeviceScope, Scope, ScopeRequest } from './hub-types.ts';
import { ADMIN, type PeopleStore, type Person } from './people.ts';
import type { MachineStore } from './store-machines.ts';
import type { MessageStore } from './store-messages.ts';
import { formatAddress, isScreen, type StoredMessage } from './store-types.ts';

interface Deps {
  readonly machineStore: MachineStore;
  readonly messageStore: MessageStore;
  readonly chatStore: ChatStore;
  readonly peopleStore: PeopleStore;
}

export class HubVisibility {
  private readonly machineStore: MachineStore;
  private readonly messageStore: MessageStore;
  private readonly chatStore: ChatStore;
  private readonly peopleStore: PeopleStore;

  constructor(deps: Deps) {
    this.machineStore = deps.machineStore;
    this.messageStore = deps.messageStore;
    this.chatStore = deps.chatStore;
    this.peopleStore = deps.peopleStore;
  }

  sees(person: Person, workspace: string): boolean {
    return person === ADMIN || this.peopleStore.workspacesOf(person).has(workspace);
  }

  /** 見えて、いまもあるワークスペース（管理者は、ないものも `sees` になる） */
  canUse(person: Person, workspace: string): boolean {
    return this.sees(person, workspace) && this.chatStore.hasWorkspace(workspace);
  }

  /**
   * 端末の要求が使えるワークスペース。エージェント（`session` と `project`）は、そのセッションで参加しているもの。
   * CLI は、持ち主が使えるもので、依頼か操作の許可が要る
   */
  deviceScope(machine: string, ask: ScopeRequest): DeviceScope | null {
    const person = this.machineStore.ownerOf(machine);
    if (person === null) return null;
    let workspace = ask.workspace;
    let by = `${machine}/${CLI_PROJECT}`;
    if (ask.session !== null) {
      const address = { machine, project: ask.project ?? '' };
      workspace = this.chatStore.workspaceOf(ask.session);
      if (workspace === null || !this.chatStore.hasMember(workspace, address)) return null;
      by = formatAddress(address);
    } else if (!this.machineStore.mayReach(machine) && !this.machineStore.mayManage(machine)) {
      return null;
    }
    return workspace !== null && this.sees(person, workspace) ? { person, workspace, by } : null;
  }

  visibleWorkspaces(person: Person): Workspace[] {
    const all = this.chatStore.workspaces();
    if (person === ADMIN) return all;
    const mine = this.peopleStore.workspacesOf(person);
    return all.filter((w) => mine.has(w.id));
  }

  /** 見えるワークスペース。見えないか、なければ null */
  visibleWorkspace(person: Person, id: string): Workspace | null {
    return this.sees(person, id) ? this.chatStore.workspace(id) : null;
  }

  /**
   * 見える端末と宛先。管理者にはすべて。ほかの人には、自分の端末と、一緒のワークスペースにいるもの。
   * `workspaces` は、呼び出し元が読んでいれば渡す
   */
  peerSight(person: Person, workspaces?: readonly Workspace[]) {
    const members =
      person === ADMIN
        ? []
        : (workspaces ?? this.visibleWorkspaces(person)).flatMap((w) => this.chatStore.members(w.id));
    const machines = new Set(members.map((m) => m.machine));
    const addresses = new Set(members.map(formatAddress));
    const mine = (machine: string) => person === ADMIN || this.owns(person, machine);
    return {
      machine: (name: string): boolean => machines.has(name) || mine(name),
      address: (address: string, machine: string): boolean => addresses.has(address) || mine(machine),
    };
  }

  visibleSessions(person: Person): string[] {
    return this.visibleWorkspaces(person).flatMap((w) => this.sessionIds(w.id));
  }

  owns(person: Person, machine: string): boolean {
    return this.machineStore.ownerOf(machine) === person;
  }

  /** そのセッションが見える人の、そのセッション */
  sessionFor(person: Person, workspace: string, session: string): Session | null {
    return this.sees(person, workspace) ? this.chatStore.session(workspace, session) : null;
  }

  nameOf(person: Person): string {
    return person === ADMIN ? '管理者' : (this.peopleStore.name(person) ?? person);
  }

  canSee(person: Person, message: StoredMessage): boolean {
    if (person === ADMIN) return true;
    if (message.session !== null) {
      const workspace = this.chatStore.workspaceOf(message.session);
      return workspace !== null && this.sees(person, workspace);
    }
    return this.owns(person, message.from.machine) || this.owns(person, message.to.machine);
  }

  /** 見える発言。なければ null */
  visibleMessage(person: Person, id: string): StoredMessage | null {
    const message = this.messageStore.message(id);
    return message !== null && this.canSee(person, message) ? message : null;
  }

  sessionsIn(person: Person, { workspace, session }: Scope): string[] | null {
    if (!this.canUse(person, workspace)) return null;
    if (session === null) return this.sessionIds(workspace);
    return this.chatStore.session(workspace, session) === null ? null : [session];
  }

  sessionIds(workspaceId: string): string[] {
    return this.chatStore.sessions(workspaceId).map((s) => s.id);
  }

  isRegistered(address: Address): boolean {
    return address.project === CLI_PROJECT
      ? this.machineStore.hasMachine(address.machine)
      : this.machineStore.hasProject(address);
  }

  /** 受ける端末の持ち主と違う人が、画面か CLI から頼んだときの、その人の名前 */
  requester(message: StoredMessage): string | null {
    if (message.kind !== 'request') return null;
    const fromScreen = isScreen(message.from.machine);
    if (!fromScreen && message.from.project !== CLI_PROJECT) return null;
    const person = fromScreen ? message.person : this.machineStore.ownerOf(message.from.machine);
    return person === null || person === this.machineStore.ownerOf(message.to.machine) ? null : this.nameOf(person);
  }

  /** 画面の人は「あなた」か名前、端末の CLI は持ち主を添える */
  labelOf(viewer: Person, message: StoredMessage, address: Address): string {
    if (isScreen(address.machine)) return message.person === viewer ? 'あなた' : this.nameOf(message.person);
    const text = formatAddress(address);
    if (address.project !== CLI_PROJECT) return text;
    const owner = this.machineStore.ownerOf(address.machine);
    return owner === null || owner === viewer ? text : `${text}（${this.nameOf(owner)}）`;
  }
}
