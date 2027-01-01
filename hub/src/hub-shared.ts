// 共有ファイル（F31）。ワークスペースを使える人と端末が、読んで版を足し、消せるのは管理者だけ。
// 依頼の本文の `#<名前>` には、そのときの最新の版を添える

import { sharedRefsIn } from '../../shared/mention.ts';
import { type FileRef, LIMITS } from '../../shared/protocol.ts';
import type { ChatStore } from './chat.ts';
import type { FileStore, StoredFile } from './files.ts';
import type { HubFiles } from './hub-files.ts';
import type { SharedFile, SharedVersion } from './hub-types.ts';
import type { HubVisibility } from './hub-visibility.ts';
import { ADMIN, type Person } from './people.ts';
import type { SharedStore } from './shared-files.ts';
import type { MessageStore } from './store-messages.ts';
import { formatAddress, OWNER_ADDRESS } from './store-types.ts';

/** `conflict` は、`base` がいまの版と違う（読み直せば保存できる） */
export type SharedSaved = { version: number } | { error: string; conflict: boolean };

/** 保存する先と、保存した者の呼び名 */
interface Target {
  readonly person: Person;
  readonly workspace: string;
  readonly by: string;
}

const refused = (error: string) => ({ error, conflict: false });
const NOT_UPLOADED = refused('保存するファイルがハブにありません。上げ直してください');

interface Deps {
  readonly chatStore: ChatStore;
  readonly messageStore: MessageStore;
  readonly fileStore: FileStore;
  readonly sharedStore: SharedStore;
  readonly visibility: HubVisibility;
  readonly files: HubFiles;
}

export class HubShared {
  private readonly chatStore: ChatStore;
  private readonly messageStore: MessageStore;
  private readonly fileStore: FileStore;
  private readonly sharedStore: SharedStore;
  private readonly visibility: HubVisibility;
  private readonly files: HubFiles;

  constructor(deps: Deps) {
    this.chatStore = deps.chatStore;
    this.messageStore = deps.messageStore;
    this.fileStore = deps.fileStore;
    this.sharedStore = deps.sharedStore;
    this.visibility = deps.visibility;
    this.files = deps.files;
  }

  private sees(person: Person, workspace: string): boolean {
    return this.visibility.sees(person, workspace) && this.chatStore.hasWorkspace(workspace);
  }

  list(person: Person, workspace: string): SharedFile[] | null {
    return this.sees(person, workspace) ? this.sharedStore.list(workspace) : null;
  }

  /** 見えないか、その名前がなければ null */
  versions(person: Person, workspace: string, name: string): SharedVersion[] | null {
    const versions = this.sees(person, workspace) ? this.sharedStore.versions(workspace, name.normalize('NFC')) : [];
    return versions.length === 0 ? null : versions;
  }

  /** `fileId` は、その人が画面から上げたもの */
  saveByPerson(
    person: Person,
    workspace: string,
    name: string,
    fileId: string,
    base: number | null,
  ): Promise<SharedSaved | null> {
    const target = this.sees(person, workspace) ? { person, workspace, by: this.visibility.nameOf(person) } : null;
    const mine = (file: StoredFile) => file.uploader.machine === OWNER_ADDRESS.machine && file.person === person;
    return this.save(target, mine, name, fileId, base);
  }

  /** `fileId` は、`target.by` の宛先が上げたもの。`target` が null なら、使えないワークスペース */
  saveByMachine(
    machine: string,
    target: Target | null,
    name: string,
    fileId: string,
    base: number | null,
  ): Promise<SharedSaved | null> {
    const mine = (file: StoredFile) =>
      file.uploader.machine === machine && (target === null || formatAddress(file.uploader) === target.by);
    return this.save(
      target !== null && this.sees(target.person, target.workspace) ? target : null,
      mine,
      name,
      fileId,
      base,
    );
  }

  /** 断るときは、上げたファイルを残さない */
  private async save(
    target: Target | null,
    mine: (file: StoredFile) => boolean,
    name: string,
    fileId: string,
    base: number | null,
  ): Promise<SharedSaved | null> {
    // 保管した名前は NFC（file-http.ts）
    name = name.normalize('NFC');
    const file = this.fileStore.find(fileId, Date.now());
    // 他人のもの・発言の添付・すでにある版は、版にしないし、捨てもしない
    if (
      file === null ||
      !mine(file) ||
      this.sharedStore.workspaceOf(fileId) !== null ||
      this.messageStore.referencedFileIds().has(fileId)
    ) {
      return target === null ? null : NOT_UPLOADED;
    }
    // 確かめと版の追加の間に await を挟まない（並行する保存で、同じ版を 2 つ作らない）
    const problem = target === null ? null : this.problem(target.workspace, name, file, base);
    if (target === null || problem !== null) {
      await this.files.discardFiles([fileId]);
      return problem;
    }
    const version = (base ?? 0) + 1;
    const dropped = this.sharedStore.add(
      target.workspace,
      name,
      version,
      fileId,
      target.by,
      Date.now(),
      LIMITS.sharedVersions,
    );
    await this.files.discardFiles(dropped);
    return { version };
  }

  private problem(
    workspace: string,
    name: string,
    file: StoredFile,
    base: number | null,
  ): { error: string; conflict: boolean } | null {
    if (file.name !== name) return refused('上げたファイルの名前が、共有ファイルの名前と違います');
    const current = this.sharedStore.current(workspace, name);
    if (base !== current) {
      const error =
        current === null
          ? `共有ファイル ${name} はありません。消されたようです`
          : base === null
            ? `共有ファイル ${name} はもうあります（版 ${current}）。読み直してから、その版を指定して保存してください`
            : `別の版（版 ${current}）が出ています。読み直してから保存してください`;
      return { error, conflict: true };
    }
    if (current === null && this.sharedStore.count(workspace) >= LIMITS.sharedFiles) {
      return refused(`共有ファイルは、ワークスペースごとに ${LIMITS.sharedFiles} 件までです`);
    }
    return null;
  }

  /** 全部の版を消す。管理者だけ */
  async delete(person: Person, workspace: string, name: string): Promise<boolean> {
    if (person !== ADMIN) return false;
    const files = this.sharedStore.remove(workspace, name.normalize('NFC'));
    await this.files.discardFiles(files);
    return files.length > 0;
  }

  /** セッションの依頼の本文が `#<名前>` で指す共有ファイルの、最新の版 */
  referenced(session: string, body: string): FileRef[] {
    // `#` のない本文（ほとんど）では、一覧を読まない
    const workspace = body.includes('#') ? this.chatStore.workspaceOf(session) : null;
    if (workspace === null) return [];
    const files = this.sharedStore.list(workspace);
    const names = sharedRefsIn(
      body,
      files.map((f) => f.name),
    );
    const byName = new Map(files.map((f) => [f.name, f]));
    // 本文で指した順に添える（入力欄の札と同じ並び）
    return names.flatMap((name) => {
      const f = byName.get(name);
      return f === undefined ? [] : [{ id: f.fileId, name: f.name, size: f.size, type: f.type, version: f.version }];
    });
  }
}
