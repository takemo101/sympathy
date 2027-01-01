// 画面と端末の一覧に出す形の組み立て（読み出しだけ。書くのは、古い完了分の掃除）
import type { Address } from '../../shared/protocol.ts';
import type { AdminKeys } from './admin-keys.ts';
import type { ArtifactStore } from './artifacts.ts';
import type { ChatStore } from './chat.ts';
import type { FileStore, StoredFile } from './files.ts';
import type { HubConnections } from './hub-connections.ts';
import { purgeExpired } from './hub-delivery.ts';
import type {
  ChatLiveView,
  ChatMember,
  ChatThread,
  ChatView,
  Impact,
  LinkState,
  MachineState,
  MachineView,
  Nav,
  Overview,
  Pending,
  ProjectUsage,
  ProjectView,
  Scope,
  ShownMessage,
} from './hub-types.ts';
import type { HubVisibility } from './hub-visibility.ts';
import { ADMIN, type Person } from './people.ts';
import type { SharedStore } from './shared-files.ts';
import type { MachineStore } from './store-machines.ts';
import type { MessageStore } from './store-messages.ts';
import {
  formatAddress,
  type MessageSummary,
  OWNER_ADDRESS,
  type ProjectRow,
  type StoredMessage,
} from './store-types.ts';

export const LIST_LIMIT = 100;
/** プロジェクトの詳細に出す依頼の数 */
const RECENT_LIMIT = 5;

interface Deps {
  readonly machineStore: MachineStore;
  readonly messageStore: MessageStore;
  readonly chatStore: ChatStore;
  readonly fileStore: FileStore;
  readonly sharedStore: SharedStore;
  readonly artifactStore: ArtifactStore;
  readonly adminKeys: AdminKeys;
  readonly visibility: HubVisibility;
  readonly connections: HubConnections;
}

export class HubScreens {
  private readonly machineStore: MachineStore;
  private readonly messageStore: MessageStore;
  private readonly chatStore: ChatStore;
  private readonly fileStore: FileStore;
  private readonly sharedStore: SharedStore;
  private readonly artifactStore: ArtifactStore;
  private readonly adminKeys: AdminKeys;
  private readonly visibility: HubVisibility;
  private readonly connections: HubConnections;

  constructor(deps: Deps) {
    this.machineStore = deps.machineStore;
    this.messageStore = deps.messageStore;
    this.chatStore = deps.chatStore;
    this.fileStore = deps.fileStore;
    this.sharedStore = deps.sharedStore;
    this.artifactStore = deps.artifactStore;
    this.adminKeys = deps.adminKeys;
    this.visibility = deps.visibility;
    this.connections = deps.connections;
  }

  /** 宛先がどのワークスペースにいて、最近何を頼まれたか */
  projectUsage(person: Person, to: Address): ProjectUsage | null {
    if (person !== ADMIN && !this.visibility.owns(person, to.machine)) return null;
    purgeExpired(this.messageStore);
    const workspaces = this.chatStore.membershipsOf(to).filter((w) => this.visibility.sees(person, w.id));
    const sessions = person === ADMIN ? null : this.visibility.visibleSessions(person);
    return { workspaces, recent: this.messageStore.requestsTo(to, RECENT_LIMIT, sessions) };
  }

  overview(person: Person): Overview {
    purgeExpired(this.messageStore);
    const now = Date.now();
    const links = new Map<string, LinkState>();
    const own = this.machineStore.machines().filter((m) => person === ADMIN || m.owner === person);
    const shown = new Set(own.map((m) => m.name));
    const machines = own.map((m): MachineView => {
      const { link, lastSeenAt } = this.connections.linkOf(m, now);
      links.set(m.name, link);
      const changedAt = link === 'offline' ? m.disconnectedAt : m.connectedAt;
      const { name, createdAt, version, reach, keyAt, rotateDays } = m;
      const mine = m.owner === person;
      const ownerName = this.visibility.nameOf(m.owner);
      const settings = { name, createdAt, version, reach, keyAt, rotateDays, manage: m.manage, mine, ownerName };
      return { ...settings, lastSeenAt, link, changedAt };
    });
    const registered = this.machineStore.projects().filter((p) => shown.has(p.machine));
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
    const events = this.machineStore.latestEvents().filter((e) => person === ADMIN || shown.has(e.machine));
    const admin = person === ADMIN;
    const counts = admin ? this.messageStore.counts() : null;
    return { now, machines, projects, events, counts, adminKeys: admin ? this.adminKeys.list() : null };
  }

  latestMessages(person: Person, scope: Scope | null): MessageSummary[] | null {
    purgeExpired(this.messageStore);
    const all = person === ADMIN ? null : this.visibility.visibleSessions(person);
    const sessions = scope === null ? all : this.visibility.sessionsIn(person, scope);
    if (scope !== null && sessions === null) return null;
    return this.messageStore.latest(LIST_LIMIT, sessions);
  }

  /** 画面に出す形（添付が消えたかどうかを添える） */
  shownMessage(person: Person, id: string): ShownMessage | null {
    const message = this.visibility.visibleMessage(person, id);
    return message === null ? null : this.shown(person, message);
  }

  nav(person: Person): Nav {
    const visible = this.visibility.visibleWorkspaces(person);
    const workspaces = visible.map((w) => ({ ...w, sessions: this.chatStore.sessions(w.id) }));
    const states = this.machineStates(this.machineStore.projects());
    if (person === ADMIN) return { workspaces, machines: states };
    // 自分の端末と、一緒のワークスペースにいる端末だけ
    const shared = new Set(visible.flatMap((w) => this.chatStore.members(w.id).map((m) => m.machine)));
    return { workspaces, machines: states.filter((m) => shared.has(m.name) || this.visibility.owns(person, m.name)) };
  }

  /** チャット画面。指定したワークスペースやセッションがなければ null */
  chat(person: Person, workspaceId: string | null, sessionId: string | null): ChatView | null {
    purgeExpired(this.messageStore);
    const workspaces = this.visibility.visibleWorkspaces(person);
    if (workspaceId === null) return { workspaces, current: null };
    const workspace = workspaces.find((w) => w.id === workspaceId);
    if (workspace === undefined) return null;
    const thread = sessionId === null ? null : this.thread(person, workspaceId, sessionId);
    if (sessionId !== null && thread === null) return null;
    const projects = this.machineStore.projects();
    return {
      workspaces,
      current: {
        workspace,
        members: this.chatMembers(person, workspaceId, projects),
        // 参加者に足せるのは、自分の端末だけ
        registered: projects
          .filter((p) => this.visibility.owns(person, p.machine))
          .map(({ machine, name, agent, access, description }) => ({
            address: formatAddress({ machine, project: name }),
            agent,
            access,
            description,
          })),
        sessions: this.chatStore.sessions(workspaceId),
        thread,
        options: this.machineStore.options(),
        impact: this.impact(sessionId === null ? this.visibility.sessionIds(workspaceId) : [sessionId]),
        artifacts: this.artifactStore.list(workspaceId),
      },
    };
  }

  /** 画面が 5 秒ごとに読み直す部分 */
  chatLive(person: Person, workspaceId: string, sessionId: string): ChatLiveView | null {
    const thread = this.visibility.sees(person, workspaceId) ? this.thread(person, workspaceId, sessionId) : null;
    if (thread === null) return null;
    const projects = this.machineStore.projects();
    const members = this.chatMembers(person, workspaceId, projects);
    return { machines: this.nav(person).machines, members, thread };
  }

  private impact(sessions: readonly string[]): Impact {
    return {
      messages: this.messageStore.countIn(sessions),
      open: this.messageStore.openIn(sessions).length,
      // 共有ファイルは、セッションを消しても残る
      files: [...this.messageStore.fileIdsIn(sessions)].filter((id) => this.sharedStore.workspaceOf(id) === null)
        .length,
    };
  }

  private shown(viewer: Person, message: StoredMessage): ShownMessage {
    const now = Date.now();
    return {
      ...message,
      later: message.kind === 'request' && this.messageStore.isHeld(message.id),
      files: message.files.map((f) => ({ ...f, deleted: this.fileStore.find(f.id, now) === null })),
      fromLabel: this.visibility.labelOf(viewer, message, message.from),
      toLabel: this.visibility.labelOf(viewer, message, message.to),
      mine: message.from.machine === OWNER_ADDRESS.machine && message.person === viewer,
    };
  }

  private thread(viewer: Person, workspaceId: string, sessionId: string): ChatThread | null {
    const session = this.chatStore.session(workspaceId, sessionId);
    if (session === null) return null;
    const messages = this.messageStore.sessionMessages(sessionId, LIST_LIMIT + 1);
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
    const ids = this.messageStore.fileIdsIn([sessionId]);
    return ids.size === 0 ? [] : this.fileStore.list(Date.now()).filter((file) => ids.has(file.id));
  }

  private pending(sessionId: string): Pending[] {
    const open = this.messageStore.openIn([sessionId]);
    if (open.length === 0) return [];
    const now = Date.now();
    const projects = new Map(
      this.machineStore.projects().map((p) => [formatAddress({ machine: p.machine, project: p.name }), p]),
    );
    const links = new Map(this.machineStore.machines().map((m) => [m.name, this.connections.linkOf(m, now).link]));
    return open.map(({ id, to, running, startedAt }) => {
      const address = formatAddress(to);
      // 受信箱は、端末の接続と関係なく待つ
      if (this.messageStore.isHeld(id)) {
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
    return this.machineStore.machines().map((m) => {
      const { link } = this.connections.linkOf(m, now);
      // 切断した機械の状態は古い
      return { name: m.name, link, busy: link !== 'offline' && busy.has(m.name) };
    });
  }

  private chatMembers(person: Person, workspaceId: string, projects: readonly ProjectRow[]): ChatMember[] {
    const now = Date.now();
    const registered = new Map(projects.map((p) => [formatAddress({ machine: p.machine, project: p.name }), p]));
    const machines = new Map(this.machineStore.machines().map((m) => [m.name, m]));
    return this.chatStore.members(workspaceId).map((member) => {
      const address = formatAddress(member);
      const { role, readOnly, attach, model, effort } = member;
      const rules = { role, readOnly, attach, model, effort };
      const project = registered.get(address);
      const machine = machines.get(member.machine);
      const mine = machine?.owner === person;
      const ownerName = machine === undefined ? '' : this.visibility.nameOf(machine.owner);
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
      const { link } = this.connections.linkOf(machine, now);
      const current = link === 'offline' ? null : project;
      const { description, access } = project;
      const busy = current?.running ?? false;
      return { address, link, busy, error: current?.error ?? null, description, access, rules, mine, ownerName };
    });
  }
}
