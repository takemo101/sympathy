// 管理者の鍵（F24）：端末の CLI から、画面と同じ操作をするための鍵。保存するのはハッシュだけ。
// 発行と取り消しは画面だけ（端末は、自分の権限を増やせない）

export interface AdminKey {
  /** 鍵の SHA-256。取り消すときの指定にも使う */
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  readonly usedAt: number | null;
}

/** 機械のキーと取り違えないための頭 */
export const ADMIN_KEY_PREFIX = 'syad_';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS admin_keys (hash TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL, used_at INTEGER);
`;

export class AdminKeys {
  private readonly sql: SqlStorage;

  constructor(sql: SqlStorage) {
    this.sql = sql;
    sql.exec(SCHEMA);
  }

  list(): AdminKey[] {
    return this.sql
      .exec<{ hash: string; name: string; created_at: number; used_at: number | null }>(
        'SELECT * FROM admin_keys ORDER BY created_at',
      )
      .toArray()
      .map((r) => ({ id: r.hash, name: r.name, createdAt: r.created_at, usedAt: r.used_at }));
  }

  add(hash: string, name: string, now: number): void {
    this.sql.exec('INSERT INTO admin_keys (hash, name, created_at) VALUES (?, ?, ?)', hash, name, now);
  }

  /** 有効な鍵なら、使った時刻を残して true */
  use(hash: string, now: number): boolean {
    return (
      this.sql.exec('UPDATE admin_keys SET used_at = ? WHERE hash = ? RETURNING hash', now, hash).toArray().length > 0
    );
  }

  remove(hash: string): void {
    this.sql.exec('DELETE FROM admin_keys WHERE hash = ?', hash);
  }
}
