// 端末の登録・キー・許可・失効と、端末から見える宛先
import { CLOSE_REVOKED, type Peer } from '../../shared/protocol.ts';
import type { ChatStore } from './chat.ts';
import { attachmentOf, drop, emit, type HubConnections } from './hub-connections.ts';
import type { HubDelivery } from './hub-delivery.ts';
import type { HubVisibility } from './hub-visibility.ts';
import { ADMIN, type Person } from './people.ts';
import { generateKey, sha256Hex } from './secret.ts';
import type { MachineStore } from './store-machines.ts';
import type { MessageStore } from './store-messages.ts';
import { formatAddress } from './store-types.ts';

const REVOKED = '宛先の端末が失効したため、処理できませんでした。';

interface Deps {
  readonly machineStore: MachineStore;
  readonly messageStore: MessageStore;
  readonly chatStore: ChatStore;
  readonly visibility: HubVisibility;
  readonly connections: HubConnections;
  readonly delivery: HubDelivery;
}

export class HubMachines {
  private readonly machineStore: MachineStore;
  private readonly messageStore: MessageStore;
  private readonly chatStore: ChatStore;
  private readonly visibility: HubVisibility;
  private readonly connections: HubConnections;
  private readonly delivery: HubDelivery;

  constructor(deps: Deps) {
    this.machineStore = deps.machineStore;
    this.messageStore = deps.messageStore;
    this.chatStore = deps.chatStore;
    this.visibility = deps.visibility;
    this.connections = deps.connections;
    this.delivery = deps.delivery;
  }

  /** 追加した機械のキー。名前が使われていれば null。平文は保存しない */
  async addMachine(person: Person, name: string): Promise<string | null> {
    const key = generateKey();
    const hash = await sha256Hex(key);
    return this.machineStore.addMachine(name, hash, Date.now(), person) ? key : null;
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
    if (!this.visibility.owns(person, name) || !this.machineStore.replaceKey(name, hash, now)) return null;
    // 失効の閉じ方（常駐が終了する）にしない：login し直せば、動いたまま新しいキーでつながる
    for (const ws of this.connections.sockets(name)) {
      this.connections.disconnected(ws);
      drop(ws, 1008, 'rekeyed');
    }
    this.machineStore.recordEvent(name, 'rekeyed', now);
    this.withdrawRequestsFrom(name);
    return key;
  }

  /** 失効できるのは、持ち主と管理者 */
  mayRevoke(person: Person, name: string): boolean {
    const owner = this.machineStore.ownerOf(name);
    return owner !== null && (person === ADMIN || owner === person);
  }

  /** 端末がなければ false。接続中なら、すぐ伝える */
  setRotateDays(person: Person, name: string, days: number): boolean {
    if (!this.visibility.owns(person, name) || !this.machineStore.setRotateDays(name, days)) return false;
    const ws = this.connections.readySocket(name);
    if (ws !== undefined) emit(ws, { type: 'policy', rotateDays: days });
    return true;
  }

  /** この端末から、ワークスペースとセッションを作り、設定を変えてよいか。端末がなければ false */
  setManage(person: Person, name: string, manage: boolean): boolean {
    return this.visibility.owns(person, name) && this.machineStore.setManage(name, manage);
  }

  /** 持ち主がこの端末に許可したことと、持ち主 */
  grants(machine: string): { reach: boolean; manage: boolean; person: Person } {
    const person = this.machineStore.ownerOf(machine) ?? ADMIN;
    return { reach: this.machineStore.mayReach(machine), manage: this.machineStore.mayManage(machine), person };
  }

  /** セッションの外で、その端末が他の端末へ依頼してよいか。端末がなければ false */
  setReach(person: Person, name: string, reach: boolean): boolean {
    return this.visibility.owns(person, name) && this.machineStore.setReach(name, reach);
  }

  revokeMachine(person: Person, name: string): boolean {
    return this.mayRevoke(person, name) && this.revoke(name);
  }

  revoke(name: string): boolean {
    if (!this.machineStore.removeMachine(name)) return false;
    // 同じ名前で別の人が作る端末に、参加の登録を引き継がせない
    this.chatStore.removeMachine(name);
    for (const ws of this.connections.sockets(name)) drop(ws, CLOSE_REVOKED, 'revoked');
    this.machineStore.recordEvent(name, 'revoked', Date.now());
    // キーが漏れていた場合に備え、送られた依頼は他の機械宛てでも、処理中でも取り消す
    this.withdrawRequestsFrom(name);
    for (const message of this.messageStore.unfinished(name)) this.delivery.finish(message, false, REVOKED);
    return true;
  }

  /** その端末が送った未完了の依頼を消し、受けた端末に取り消しを伝える */
  private withdrawRequestsFrom(name: string): void {
    for (const request of this.messageStore.deleteOpenRequestsFrom(name))
      this.connections.cancel(request.to_machine, request.id);
  }

  /** その端末の持ち主に見える宛先：自分の端末と、一緒のワークスペースにいるもの */
  peers(machine: string): Peer[] {
    const person = this.machineStore.ownerOf(machine) ?? ADMIN;
    const shared = new Set(
      this.visibility.visibleWorkspaces(person).flatMap((w) => this.chatStore.members(w.id).map(formatAddress)),
    );
    const online = new Set(
      this.connections
        .sockets()
        .map(attachmentOf)
        .filter((a) => a.state === 'ready')
        .map((a) => a.machine),
    );
    return this.machineStore
      .projects()
      .filter(
        (p) => person === ADMIN || this.visibility.owns(person, p.machine) || shared.has(`${p.machine}/${p.name}`),
      )
      .map((p) => ({
        address: formatAddress({ machine: p.machine, project: p.name }),
        agent: p.agent,
        access: p.access,
        description: p.description,
        online: online.has(p.machine),
      }));
  }
}
