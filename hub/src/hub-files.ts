// ファイルの使用量の予約・見える範囲・期限（本体は R2、記録は FileStore）
import { type Address, type FileRef, LIMITS } from '../../shared/protocol.ts';
import { type FileList, type FileStore, fileType, type StoredFile } from './files.ts';
import type { Scope } from './hub-types.ts';
import type { HubVisibility } from './hub-visibility.ts';
import { ADMIN, type Person } from './people.ts';
import type { SharedStore } from './shared-files.ts';
import type { MachineStore } from './store-machines.ts';
import type { MessageStore } from './store-messages.ts';
import { OWNER_ADDRESS } from './store-types.ts';

/** R2 が 1 回で消せる数 */
const DELETE_BATCH = 1000;

interface Deps {
  readonly storage: DurableObjectStorage;
  readonly bucket: R2Bucket;
  readonly fileStore: FileStore;
  readonly sharedStore: SharedStore;
  readonly machineStore: MachineStore;
  readonly messageStore: MessageStore;
  readonly visibility: HubVisibility;
}

export class HubFiles {
  private readonly storage: DurableObjectStorage;
  private readonly bucket: R2Bucket;
  private readonly fileStore: FileStore;
  private readonly sharedStore: SharedStore;
  private readonly machineStore: MachineStore;
  private readonly messageStore: MessageStore;
  private readonly visibility: HubVisibility;

  constructor(deps: Deps) {
    this.storage = deps.storage;
    this.bucket = deps.bucket;
    this.fileStore = deps.fileStore;
    this.sharedStore = deps.sharedStore;
    this.machineStore = deps.machineStore;
    this.messageStore = deps.messageStore;
    this.visibility = deps.visibility;
  }

  /** 画面からの取得。見える発言の添付と、まだ送っていない画面の添付（ID は推測できない） */
  mayDownload(person: Person, id: string): boolean {
    if (person === ADMIN) return true;
    // 共有ファイルは、上げた者ではなく、ワークスペースを使えるかで決める
    const workspace = this.sharedStore.workspaceOf(id);
    if (workspace !== null) return this.visibility.sees(person, workspace);
    if (this.messageStore.fileIdsIn(this.visibility.visibleSessions(person)).has(id)) return true;
    const file = this.fileStore.find(id, Date.now());
    if (file === null) return false;
    if (file.uploader.machine !== OWNER_ADDRESS.machine) return this.visibility.owns(person, file.uploader.machine);
    // 画面から上げて、まだ送っていないものは、上げた人だけ
    return file.person === person && !this.messageStore.referencedFileIds().has(id);
  }

  /** 端末からの取得。持ち主が見られるものと、その端末あて・発のもの */
  mayFetch(machine: string, id: string): boolean {
    const person = this.machineStore.ownerOf(machine);
    return person !== null && (this.mayDownload(person, id) || this.messageStore.refersTo(machine, id));
  }

  /** 保存の前に使用量を予約する。持ち主（機械を持たない）のほかは、登録済みの送り主だけ */
  async reserveFile(
    uploader: Address,
    name: string,
    size: number,
    person: Person,
  ): Promise<FileRef | 'unknown_project' | 'storage_full'> {
    if (uploader.machine !== OWNER_ADDRESS.machine && !this.visibility.isRegistered(uploader)) return 'unknown_project';
    // 確かめと予約の間に await を挟まない（並行する送信で上限を超えさせない）
    if (this.fileStore.used() + size > LIMITS.storage) return 'storage_full';
    const file: FileRef = { id: crypto.randomUUID(), name, size, type: fileType(name) };
    this.fileStore.reserve(file, uploader, Date.now(), person);
    await this.scheduleExpiry();
    return file;
  }

  /** `scope` があれば、その中の発言に添えたファイルだけ（使用量は全体）。範囲がなければ null */
  fileList(person: Person, scope: Scope | null): FileList | null {
    const used = this.fileStore.used();
    if (scope === null && person === ADMIN) return { files: this.fileStore.list(Date.now()), used };
    const sessions =
      scope === null ? this.visibility.visibleSessions(person) : this.visibility.sessionsIn(person, scope);
    return sessions === null ? null : { files: this.filesIn(sessions), used };
  }

  /** そのセッションの発言に添えて、いま残っているファイル。新しい順（共有ファイルの版は含まない） */
  filesIn(sessions: readonly string[]): StoredFile[] {
    const ids = this.messageStore.fileIdsIn(sessions);
    return ids.size === 0 ? [] : this.fileStore.list(Date.now()).filter((file) => ids.has(file.id));
  }

  /** そのセッションの発言に添えたファイルの ID。共有ファイルの版は、セッションを消しても残るので含まない */
  attachmentIdsIn(sessions: readonly string[]): string[] {
    return [...this.messageStore.fileIdsIn(sessions)].filter((id) => this.sharedStore.workspaceOf(id) === null);
  }

  /** 添えたファイルを消す。共有ファイルの版は、ここでは消せない */
  async deleteFile(id: string): Promise<boolean> {
    if (this.fileStore.find(id, Date.now()) === null || this.sharedStore.workspaceOf(id) !== null) return false;
    await this.discardFiles([id]);
    return true;
  }

  /** R2 と一覧から消す */
  async discardFiles(ids: string[]): Promise<void> {
    // R2 から消している間も、ほかの要求は進む。消すと決めたものは、先に使えなくする（版や添付にさせない）。
    // 消せなければ、予約と同じ扱いで、期限の処理がもう一度消す
    for (const id of ids) this.fileStore.retire(id);
    for (let at = 0; at < ids.length; at += DELETE_BATCH) {
      const batch = ids.slice(at, at + DELETE_BATCH);
      await this.bucket.delete(batch);
      for (const id of batch) this.fileStore.remove(id);
    }
  }

  /** 期限の切れたファイルを消し、次の期限に起きる */
  async expire(): Promise<void> {
    await this.discardFiles(this.fileStore.expired(Date.now()));
    await this.scheduleExpiry();
  }

  private async scheduleExpiry(): Promise<void> {
    const at = this.fileStore.nextExpiry();
    if (at === null) return;
    const current = await this.storage.getAlarm();
    if (current === null || at < current) await this.storage.setAlarm(at);
  }

  /**
   * `ids` のうち、その機械（画面は空）が送って、まだあるもの。画面の分は、`person` が上げたもの。
   * 共有ファイルの版は、添付にしない（本文の `#<名前>` で指す）
   */
  attached(machine: string, ids: readonly string[], person: Person = ADMIN): FileRef[] {
    const now = Date.now();
    const files: FileRef[] = [];
    for (const id of ids) {
      const file = this.fileStore.find(id, now);
      if (file === null || file.uploader.machine !== machine || this.sharedStore.workspaceOf(id) !== null) continue;
      if (machine === OWNER_ADDRESS.machine && file.person !== person) continue;
      files.push({ id, name: file.name, size: file.size, type: file.type });
    }
    return files;
  }
}
