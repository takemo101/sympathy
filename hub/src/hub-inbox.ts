// 受信箱（F26）：配らずに保管した依頼を、端末が取り出して返し、画面が一覧・取り消しする
import { LIMITS, utf8Length } from '../../shared/protocol.ts';
import type { ChatStore } from './chat.ts';
import { type HubDelivery, STOPPED } from './hub-delivery.ts';
import type { HubFiles } from './hub-files.ts';
import { tooLarge } from './hub-limits.ts';
import { LIST_LIMIT } from './hub-screens.ts';
import type { InboxItem, InboxRow, Scope } from './hub-types.ts';
import type { HubVisibility } from './hub-visibility.ts';
import type { Person } from './people.ts';
import type { MachineStore } from './store-machines.ts';
import type { MessageStore } from './store-messages.ts';
import { formatAddress, OWNER_ADDRESS, type StoredMessage } from './store-types.ts';

interface Deps {
  readonly machineStore: MachineStore;
  readonly messageStore: MessageStore;
  readonly chatStore: ChatStore;
  readonly visibility: HubVisibility;
  readonly files: HubFiles;
  readonly delivery: HubDelivery;
}

export class HubInbox {
  private readonly machineStore: MachineStore;
  private readonly messageStore: MessageStore;
  private readonly chatStore: ChatStore;
  private readonly visibility: HubVisibility;
  private readonly files: HubFiles;
  private readonly delivery: HubDelivery;

  constructor(deps: Deps) {
    this.machineStore = deps.machineStore;
    this.messageStore = deps.messageStore;
    this.chatStore = deps.chatStore;
    this.visibility = deps.visibility;
    this.files = deps.files;
    this.delivery = deps.delivery;
  }

  /** 端末の受信箱：その端末あての未完了。`project` が null なら全プロジェクト。古い順 */
  inboxOf(machine: string, project: string | null): InboxItem[] {
    return this.messageStore.heldOpen(machine, project, LIST_LIMIT).map((m) => this.inboxItem(m));
  }

  /** 取り出して「対応中」にする。その端末の受信箱にない（終わった・取り消された）なら null */
  inboxTake(machine: string, id: string): InboxItem | null {
    const message = this.openHeld(machine, id);
    if (message === null) return null;
    this.messageStore.markRunning(id, machine, Date.now());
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
    const files = this.files.attached(machine, ids);
    if (files.length !== ids.length) return { error: '添付したファイルがハブにありません。添え直してください' };
    const rules = message.session === null ? null : this.chatStore.rulesFor(message.session, message.to);
    if (files.length > 0 && rules !== null && !rules.attach) return { error: 'この依頼の返信には、添付できません' };
    this.delivery.finish(message, ok, body, files);
    return { error: null };
  }

  private openHeld(machine: string, id: string): StoredMessage | null {
    const message = this.messageStore.isHeld(id) ? this.messageStore.message(id) : null;
    return message === null || message.to.machine !== machine || message.state === 'done' ? null : message;
  }

  private inboxItem(message: StoredMessage): InboxItem {
    const fromScreen = message.from.machine === OWNER_ADDRESS.machine;
    const access = this.machineStore
      .projects()
      .find((p) => p.machine === message.to.machine && p.name === message.to.project)?.access;
    const workspace = message.session === null ? null : this.chatStore.workspaceOf(message.session);
    const rules = message.session === null ? null : this.chatStore.rulesFor(message.session, message.to);
    return {
      id: message.id,
      to: formatAddress(message.to),
      from: fromScreen ? `${this.visibility.nameOf(message.person)}（画面）` : formatAddress(message.from),
      // 端末の持ち主と違う人からの依頼なら、その名前
      person: this.visibility.requester(message),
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
    const sessions = scope === null ? null : this.visibility.sessionsIn(person, scope);
    if (scope !== null && sessions === null) return null;
    const rows: InboxRow[] = [];
    for (const m of this.messageStore.heldAll()) {
      if (sessions === null ? !this.visibility.canSee(person, m) : m.session === null || !sessions.includes(m.session))
        continue;
      const status =
        m.state !== 'done'
          ? m.state
          : m.reply?.body === STOPPED
            ? 'cancelled'
            : m.reply?.ok === false
              ? 'failed'
              : 'done';
      const from = this.visibility.labelOf(person, m, m.from);
      const to = formatAddress(m.to);
      rows.push({ id: m.id, from, to, excerpt: m.body.slice(0, 120), createdAt: m.createdAt, status });
      if (rows.length === LIST_LIMIT) break;
    }
    return rows;
  }

  /** 画面からの取り消し */
  inboxCancel(person: Person, id: string): boolean {
    const message = this.messageStore.isHeld(id) ? this.messageStore.message(id) : null;
    if (message === null || !this.visibility.canSee(person, message)) return false;
    this.delivery.abort(message);
    return true;
  }
}
