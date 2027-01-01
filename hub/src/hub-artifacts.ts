// 共有アーティファクト（F21・F22）。ワークスペースを使える人と端末が、版を足し、状態と表を読み書きする
import { CLI_PROJECT, LIMITS, utf8Length } from '../../shared/protocol.ts';
import { readable } from '../../shared/text.ts';
import type { ArtifactDb } from './artifact-db.ts';
import type { Artifact, ArtifactError, ArtifactState, ArtifactStore } from './artifacts.ts';
import type { ChatStore } from './chat.ts';
import { parseMarkdown } from './fences.ts';
import type { HubSending } from './hub-sending.ts';
import type { ArtifactPageData } from './hub-types.ts';
import type { HubVisibility } from './hub-visibility.ts';
import type { HubWorkspaces } from './hub-workspaces.ts';
import { ADMIN, type Person } from './people.ts';
import type { Presence, Present } from './presence.ts';
import type { MachineStore } from './store-machines.ts';
import { formatAddress } from './store-types.ts';

/** アプリからの要求（JSON の文字列）。形は、受け取る側が確かめる */
function appRequest(text: string): { value: unknown } | { error: string } {
  if (text.length > LIMITS.appRequest) return { error: '要求が大きすぎます' };
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return { error: '要求は JSON にしてください' };
  }
}

interface Deps {
  readonly machineStore: MachineStore;
  readonly chatStore: ChatStore;
  readonly artifactStore: ArtifactStore;
  readonly records: ArtifactDb;
  readonly presence: Presence;
  readonly visibility: HubVisibility;
  readonly workspaces: HubWorkspaces;
  readonly sending: HubSending;
}

export class HubArtifacts {
  private readonly machineStore: MachineStore;
  private readonly chatStore: ChatStore;
  private readonly artifactStore: ArtifactStore;
  private readonly records: ArtifactDb;
  private readonly presence: Presence;
  private readonly visibility: HubVisibility;
  private readonly workspaces: HubWorkspaces;
  private readonly sending: HubSending;

  constructor(deps: Deps) {
    this.machineStore = deps.machineStore;
    this.chatStore = deps.chatStore;
    this.artifactStore = deps.artifactStore;
    this.records = deps.records;
    this.presence = deps.presence;
    this.visibility = deps.visibility;
    this.workspaces = deps.workspaces;
    this.sending = deps.sending;
  }

  private artifactFor(person: Person, id: string): Artifact | null {
    const artifact = this.artifactStore.find(id);
    return artifact !== null && this.visibility.sees(person, artifact.workspace) ? artifact : null;
  }

  artifactList(person: Person, workspace: string): Artifact[] | null {
    return this.visibility.sees(person, workspace) && this.chatStore.hasWorkspace(workspace)
      ? this.artifactStore.list(workspace)
      : null;
  }

  artifactPage(person: Person, id: string): ArtifactPageData | null {
    const artifact = this.artifactFor(person, id);
    if (artifact === null) return null;
    // アプリから送る時の、宛先とセッションの選択肢
    const members = this.chatStore.members(artifact.workspace).map(formatAddress);
    const sessions = this.chatStore.sessions(artifact.workspace);
    // 消されたセッションは、初期値にしない
    const last = this.artifactStore.session(id);
    const session = sessions.some((s) => s.id === last) ? last : null;
    return { artifact, versions: this.artifactStore.versions(id), members, sessions, session };
  }

  /** いまの版の HTML と番号（部分の書き換えの元） */
  artifactSource(person: Person, id: string): { html: string; version: number } | null {
    const artifact = this.artifactFor(person, id);
    const html = artifact === null ? null : this.artifactStore.html(id, artifact.version);
    return artifact === null || html === null ? null : { html, version: artifact.version };
  }

  /** 開いた画面のエラー。最新の版の分だけを残す */
  reportArtifactError(person: Person, id: string, version: unknown, text: unknown): boolean {
    const artifact = this.artifactFor(person, id);
    if (artifact === null) return false;
    if (version === artifact.version && typeof text === 'string' && text !== '') {
      this.artifactStore.addError(
        id,
        text.slice(0, LIMITS.artifactErrorText),
        this.visibility.nameOf(person),
        Date.now(),
        LIMITS.artifactErrors,
      );
    }
    return true;
  }

  artifactErrors(person: Person, id: string): { version: number; errors: ArtifactError[] } | null {
    const artifact = this.artifactFor(person, id);
    return artifact === null ? null : { version: artifact.version, errors: this.artifactStore.errors(id) };
  }

  /** 見えなければ null */
  artifactPresence(
    person: Person,
    id: string,
    client: unknown,
    value: unknown,
  ): { people: Present[] } | { error: string } | null {
    if (this.artifactFor(person, id) === null) return null;
    const people = this.presence.beat(id, person, client, value, Date.now(), (p) => this.visibility.nameOf(p));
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
    if (typeof version !== 'number' || this.artifactStore.html(id, version) === null)
      return { error: 'この版はありません' };
    const chosen = typeof session === 'string' && session !== '' ? session : null;
    const target = chosen ?? this.workspaces.createSession(person, artifact.workspace, artifact.name);
    if (target === null) return null;
    const text = `（アーティファクト「${artifact.name}」版 ${version} から、本人が確かめて送った内容）\n${shown}`;
    const sent = this.sending.sendAsOwner(person, artifact.workspace, target, recipients, text, []);
    if (sent === null) return null;
    // 送れなければ、作った空のセッションを残さない
    if (sent.error !== null && chosen === null) this.chatStore.deleteSession(target);
    if (sent.error !== null) return { error: sent.error };
    this.artifactStore.setSession(id, target);
    return { session: target };
  }

  /** `version` を省くと最新 */
  artifactHtml(person: Person, id: string, version: number | null): string | null {
    const artifact = this.artifactFor(person, id);
    return artifact === null ? null : this.artifactStore.html(id, version ?? artifact.version);
  }

  /**
   * 枠に出す HTML と、その版に外部との通信を許すか。1 回の呼び出しで決める：
   * 判定の後に公開された版を、許可したものとして出さない
   */
  artifactFrame(person: Person, id: string, version: number | null): { html: string; network: boolean } | null {
    const artifact = this.artifactFor(person, id);
    if (artifact === null) return null;
    const shown = version ?? artifact.version;
    const html = this.artifactStore.html(id, shown);
    return html === null ? null : { html, network: artifact.network === shown };
  }

  /** 管理者が、確かめた版を指定して許可する。null で取り消す */
  setArtifactNetwork(person: Person, id: string, version: number | null): boolean {
    if (person !== ADMIN || this.artifactStore.find(id) === null) return false;
    if (version !== null && this.artifactStore.html(id, version) === null) return false;
    this.artifactStore.setNetwork(id, version);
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
    if (!this.visibility.sees(person, workspace) || !this.chatStore.hasWorkspace(workspace)) return null;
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
      if (this.artifactStore.list(workspace).length >= LIMITS.artifacts) {
        return { error: `アーティファクトは、ワークスペースごとに ${LIMITS.artifacts} 件までです` };
      }
      id = crypto.randomUUID();
      this.artifactStore.create(id, workspace, name, now);
      const origin = input.session ?? null;
      if (origin !== null && this.chatStore.session(workspace, origin) !== null)
        this.artifactStore.setSession(id, origin);
    } else {
      const found = this.artifactStore.find(id);
      if (found?.workspace !== workspace) return null;
      if (input.base != null && found.version !== input.base) {
        return { error: '別の版が出ています。読み直してから書き換えてください' };
      }
    }
    const by = input.by ?? this.visibility.nameOf(person);
    return { id, version: this.artifactStore.addVersion(id, html, by, now, LIMITS.artifactVersions) };
  }

  /** 発言の ` ```html ` の n 番目と、そのワークスペース。セッションの発言でなければ null */
  messageHtml(
    person: Person,
    id: string,
    n: number,
  ): { workspace: string; html: string; session: string | null } | null {
    const message = this.visibility.visibleMessage(person, id);
    const workspace = message?.session == null ? null : this.chatStore.workspaceOf(message.session);
    const fence = message === null ? undefined : parseMarkdown(message.body).html[n];
    return workspace === null || fence === undefined
      ? null
      : { workspace, html: fence.text, session: message?.session ?? null };
  }

  deleteArtifact(person: Person, id: string): string | null {
    const artifact = this.artifactStore.find(id);
    if (person !== ADMIN || artifact === null) return null;
    this.records.remove(id);
    this.presence.remove(id);
    this.artifactStore.remove(id);
    return artifact.workspace;
  }

  /** `since` から変わっていなければ、番号だけ（`entries` は null） */
  artifactState(
    person: Person,
    id: string,
    since: number | null,
  ): { revision: number; entries: ArtifactState['entries'] | null } | null {
    if (this.artifactFor(person, id) === null) return null;
    const revision = this.artifactStore.revision(id);
    return since === revision ? { revision, entries: null } : this.artifactStore.state(id);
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
      const { count, size } = this.artifactStore.others(id, key);
      if (count >= LIMITS.stateKeys || size + key.length + value.length > LIMITS.stateTotal) {
        return { error: '状態がいっぱいです。不要な項目を消してください' };
      }
    }
    return { revision: this.artifactStore.set(id, key, value) };
  }

  /** アーティファクト全体で、あと書き足せるバイト数（版と記録で共通） */
  private artifactRoom(): number {
    return LIMITS.artifactStorage - this.artifactStore.used() - this.records.used();
  }

  /** `request` は表の操作（JSON の文字列）。応答も JSON の文字列 */
  artifactDb(person: Person, id: string, request: string): { value: string } | { error: string } | null {
    if (this.artifactFor(person, id) === null) return null;
    const parsed = appRequest(request);
    if ('error' in parsed) return parsed;
    const result = this.records.run(id, parsed.value, () => this.artifactRoom());
    if ('error' in result) return result;
    if (result.changed) this.artifactStore.touch(id);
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
    const person = this.machineStore.ownerOf(machine);
    if (person === null) return null;
    let workspace: string | null;
    let by = `${machine}/${CLI_PROJECT}`;
    if (ask.session !== null) {
      const address = { machine, project: ask.project ?? '' };
      workspace = this.chatStore.workspaceOf(ask.session);
      if (workspace === null || !this.chatStore.hasMember(workspace, address)) return null;
      by = formatAddress(address);
    } else {
      if (!this.machineStore.mayReach(machine) && !this.machineStore.mayManage(machine)) return null;
      workspace = ask.workspace ?? (ask.id === null ? null : (this.artifactStore.find(ask.id)?.workspace ?? null));
    }
    if (workspace === null || !this.visibility.sees(person, workspace)) return null;
    // 別のワークスペースのものは、ID を知っていても使えない
    if (ask.id !== null && this.artifactStore.find(ask.id)?.workspace !== workspace) return null;
    return { person, workspace, by };
  }
}
