// ファイルの使用量の予約・見える範囲・期限（本体は R2、記録は FileStore）
import { type Address, type FileRef, LIMITS } from '../../shared/protocol.ts';
import { type FileList, type FileStore, fileType } from './files.ts';
import type { Scope } from './hub-types.ts';
import type { HubVisibility } from './hub-visibility.ts';
import { ADMIN, type Person } from './people.ts';
import type { MachineStore } from './store-machines.ts';
import type { MessageStore } from './store-messages.ts';
import { OWNER_ADDRESS } from './store-types.ts';

interface Deps {
  readonly storage: DurableObjectStorage;
  readonly bucket: R2Bucket;
  readonly fileStore: FileStore;
  readonly machineStore: MachineStore;
  readonly messageStore: MessageStore;
  readonly visibility: HubVisibility;
}

export class HubFiles {
  private readonly storage: DurableObjectStorage;
  private readonly bucket: R2Bucket;
  private readonly fileStore: FileStore;
  private readonly machineStore: MachineStore;
  private readonly messageStore: MessageStore;
  private readonly visibility: HubVisibility;

  constructor(deps: Deps) {
    this.storage = deps.storage;
    this.bucket = deps.bucket;
    this.fileStore = deps.fileStore;
    this.machineStore = deps.machineStore;
    this.messageStore = deps.messageStore;
    this.visibility = deps.visibility;
  }

  /** 画面からの取得。見える発言の添付と、まだ送っていない画面の添付（ID は推測できない） */
  mayDownload(person: Person, id: string): boolean {
    if (person === ADMIN) return true;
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
    const files = this.fileStore.list(Date.now());
    const used = this.fileStore.used();
    if (scope === null && person === ADMIN) return { files, used };
    const sessions =
      scope === null ? this.visibility.visibleSessions(person) : this.visibility.sessionsIn(person, scope);
    if (sessions === null) return null;
    const ids = this.messageStore.fileIdsIn(sessions);
    return { files: files.filter((file) => ids.has(file.id)), used };
  }

  async deleteFile(id: string): Promise<boolean> {
    if (this.fileStore.find(id, Date.now()) === null) return false;
    await this.discardFiles([id]);
    return true;
  }

  /** R2 と一覧から消す */
  async discardFiles(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.bucket.delete(ids);
    for (const id of ids) this.fileStore.remove(id);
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

  /** `ids` のうち、その機械（画面は空）が送って、まだあるもの。画面の分は、`person` が上げたもの */
  attached(machine: string, ids: readonly string[], person: Person = ADMIN): FileRef[] {
    const now = Date.now();
    const files: FileRef[] = [];
    for (const id of ids) {
      const file = this.fileStore.find(id, now);
      if (file === null || file.uploader.machine !== machine) continue;
      if (machine === OWNER_ADDRESS.machine && file.person !== person) continue;
      files.push({ id, name: file.name, size: file.size, type: file.type });
    }
    return files;
  }
}
