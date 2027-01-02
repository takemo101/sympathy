// 添えたファイル（F13）の一覧・使用量・期限。実体は R2 にあり、ここは Durable Object の SQLite だけを持つ
import { type Address, type FileRef, LIMITS } from '../../shared/protocol.ts';

const FILE_TTL_MS = LIMITS.fileDays * 24 * 60 * 60 * 1000;
/** 保存の途中で止まった予約を捨てるまで */
const UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;
/** R2 が 1 回で消せる数 */
export const DELETE_BATCH = 1000;
/** 共有ファイル（F31）の版（shared-files.ts の表）。期限がなく、添付の一覧にも出さない */
const SHARED = '(SELECT file FROM shared_versions)';

/** その場で見せてよい種類。ここにないもの（HTML・SVG・文書）は、保存だけにする */
const PREVIEW: readonly (readonly [string, string])[] = [
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['avif', 'image/avif'],
  ['mp4', 'video/mp4'],
  ['m4v', 'video/mp4'],
  ['mov', 'video/quicktime'],
  ['webm', 'video/webm'],
  ['mp3', 'audio/mpeg'],
  ['m4a', 'audio/mp4'],
  ['aac', 'audio/aac'],
  ['wav', 'audio/wav'],
  ['ogg', 'audio/ogg'],
  ['flac', 'audio/flac'],
];

const TYPES = new Map<string, string>([
  ...PREVIEW,
  ['svg', 'image/svg+xml'],
  ['html', 'text/html; charset=utf-8'],
  ['htm', 'text/html; charset=utf-8'],
  ['txt', 'text/plain; charset=utf-8'],
  ['log', 'text/plain; charset=utf-8'],
  ['md', 'text/markdown; charset=utf-8'],
  ['csv', 'text/csv; charset=utf-8'],
  ['json', 'application/json'],
  ['pdf', 'application/pdf'],
  ['zip', 'application/zip'],
]);

const PREVIEW_TYPES = new Set(PREVIEW.map(([, type]) => type));

/** 種類は名前の拡張子から決める（送り手の申告は使わない） */
export function fileType(name: string): string {
  const dot = name.lastIndexOf('.');
  return (dot < 0 ? undefined : TYPES.get(name.slice(dot + 1).toLowerCase())) ?? 'application/octet-stream';
}

export function previewKind(type: string): 'image' | 'video' | 'audio' | null {
  return PREVIEW_TYPES.has(type) ? (type.slice(0, type.indexOf('/')) as 'image' | 'video' | 'audio') : null;
}

export type StoredFile = FileRef & {
  /** 送った端末。持ち主は `@owner` */
  readonly uploader: Address;
  /** 画面から上げた人（`ADMIN` は空文字）。端末が上げたものは空 */
  readonly person: string;
  readonly createdAt: number;
};

/** 画面に出す、保管の一覧と使用量 */
export interface FileList {
  readonly files: StoredFile[];
  readonly used: number;
}

export const expiresAt = (file: StoredFile): number => file.createdAt + FILE_TTL_MS;

type Row = {
  id: string;
  name: string;
  size: number;
  type: string;
  machine: string;
  project: string;
  created_at: number;
  person: string;
};

const COLUMNS = 'id, name, size, type, machine, project, created_at, person';

const toFile = (r: Row): StoredFile => ({
  id: r.id,
  name: r.name,
  size: r.size,
  type: r.type,
  uploader: { machine: r.machine, project: r.project },
  createdAt: r.created_at,
  person: r.person,
});

// `ready` が 0 の行は、R2 へ保存している途中の予約。使用量には数え、ほかからは見えない
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, size INTEGER NOT NULL, type TEXT NOT NULL,
    machine TEXT NOT NULL, project TEXT NOT NULL, created_at INTEGER NOT NULL, ready INTEGER NOT NULL DEFAULT 0,
    person TEXT NOT NULL DEFAULT ''
  );
`;

export class FileStore {
  private readonly sql: SqlStorage;

  constructor(sql: SqlStorage) {
    this.sql = sql;
    sql.exec(SCHEMA);
  }

  used(): number {
    return this.sql.exec<{ n: number }>('SELECT COALESCE(SUM(size), 0) AS n FROM files').one().n;
  }

  reserve(file: FileRef, uploader: Address, now: number, person: string): void {
    this.sql.exec(
      `INSERT INTO files (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      file.id,
      file.name,
      file.size,
      file.type,
      uploader.machine,
      uploader.project,
      now,
      person,
    );
  }

  /** 予約がもうなければ false */
  commit(id: string): boolean {
    return this.sql.exec('UPDATE files SET ready = 1 WHERE id = ? RETURNING id', id).toArray().length > 0;
  }

  /** 保存の途中と同じ扱いに戻す：使用量には数え、ほかからは見えない */
  retire(id: string): void {
    this.sql.exec('UPDATE files SET ready = 0 WHERE id = ?', id);
  }

  remove(id: string): void {
    this.sql.exec('DELETE FROM files WHERE id = ?', id);
  }

  /** 保存が済み、期限内か、共有ファイルの版 */
  find(id: string, now: number): StoredFile | null {
    const rows = this.sql.exec<Row>(
      `SELECT ${COLUMNS} FROM files WHERE id = ? AND ready = 1 AND (created_at > ? OR id IN ${SHARED})`,
      id,
      now - FILE_TTL_MS,
    );
    const row = rows.toArray()[0];
    return row === undefined ? null : toFile(row);
  }

  /** 添えたファイル。新しい順 */
  list(now: number): StoredFile[] {
    return this.sql
      .exec<Row>(
        `SELECT ${COLUMNS} FROM files WHERE ready = 1 AND created_at > ? AND id NOT IN ${SHARED} ORDER BY rowid DESC`,
        now - FILE_TTL_MS,
      )
      .toArray()
      .map(toFile);
  }

  /** 次に期限が切れる時刻 */
  nextExpiry(): number | null {
    return this.sql
      .exec<{ at: number | null }>(
        `SELECT MIN(created_at + CASE ready WHEN 1 THEN ? ELSE ? END) AS at FROM files WHERE id NOT IN ${SHARED}`,
        FILE_TTL_MS,
        UPLOAD_TTL_MS,
      )
      .one().at;
  }

  /** 期限が切れたもの（R2 が 1 回で消せる数まで） */
  expired(now: number): string[] {
    return this.sql
      .exec<{ id: string }>(
        `SELECT id FROM files WHERE created_at <= CASE ready WHEN 1 THEN ? ELSE ? END AND id NOT IN ${SHARED} LIMIT ?`,
        now - FILE_TTL_MS,
        now - UPLOAD_TTL_MS,
        DELETE_BATCH,
      )
      .toArray()
      .map((r) => r.id);
  }
}
