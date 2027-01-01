// 共有ファイル（F31）の保管：ワークスペースの名前つきのファイルと、その版。
// 版の実体は R2 と `files` の表にあり（files.ts）、この表にある間は 30 日の期限で消えない
import type { SharedFile, SharedVersion } from './hub-types.ts';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS shared_versions (
    workspace TEXT NOT NULL, name TEXT NOT NULL, version INTEGER NOT NULL, file TEXT NOT NULL UNIQUE,
    by TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (workspace, name, version)
  );
`;

type Row = { name: string; version: number; file: string; size: number; type: string; by: string; at: number };

const SELECT = `SELECT s.name, s.version, s.file, f.size, f.type, s.by, s.at
  FROM shared_versions s JOIN files f ON f.id = s.file`;

export class SharedStore {
  private readonly sql: SqlStorage;

  constructor(sql: SqlStorage) {
    this.sql = sql;
    sql.exec(SCHEMA);
  }

  /** 各ファイルの最新の版。名前の順 */
  list(workspace: string): SharedFile[] {
    return this.sql
      .exec<Row>(
        `${SELECT} WHERE s.workspace = ? AND s.version =
           (SELECT MAX(version) FROM shared_versions m WHERE m.workspace = s.workspace AND m.name = s.name)
         ORDER BY s.name`,
        workspace,
      )
      .toArray()
      .map(({ file, at, ...r }) => ({ ...r, fileId: file, updatedAt: at }));
  }

  /** 新しい順。その名前がなければ空 */
  versions(workspace: string, name: string): SharedVersion[] {
    return this.sql
      .exec<Row>(`${SELECT} WHERE s.workspace = ? AND s.name = ? ORDER BY s.version DESC`, workspace, name)
      .toArray()
      .map((r) => ({ version: r.version, fileId: r.file, size: r.size, by: r.by, at: r.at }));
  }

  /** いまの版の番号。その名前がなければ null */
  current(workspace: string, name: string): number | null {
    return this.sql
      .exec<{ version: number | null }>(
        'SELECT MAX(version) AS version FROM shared_versions WHERE workspace = ? AND name = ?',
        workspace,
        name,
      )
      .one().version;
  }

  count(workspace: string): number {
    return this.sql
      .exec<{ n: number }>('SELECT COUNT(DISTINCT name) AS n FROM shared_versions WHERE workspace = ?', workspace)
      .one().n;
  }

  /** そのファイルがどれかの版なら、そのワークスペース */
  workspaceOf(file: string): string | null {
    const rows = this.sql.exec<{ workspace: string }>('SELECT workspace FROM shared_versions WHERE file = ?', file);
    return rows.toArray()[0]?.workspace ?? null;
  }

  /** 版を足し、`keep` より古い版を外す。外した版のファイルの ID を返す */
  add(workspace: string, name: string, version: number, file: string, by: string, at: number, keep: number): string[] {
    this.sql.exec(
      'INSERT INTO shared_versions (workspace, name, version, file, by, at) VALUES (?, ?, ?, ?, ?, ?)',
      workspace,
      name,
      version,
      file,
      by,
      at,
    );
    return this.files(
      'DELETE FROM shared_versions WHERE workspace = ? AND name = ? AND version <= ? RETURNING file',
      workspace,
      name,
      version - keep,
    );
  }

  /** 全部の版を外して、そのファイルの ID を返す */
  remove(workspace: string, name: string): string[] {
    return this.files('DELETE FROM shared_versions WHERE workspace = ? AND name = ? RETURNING file', workspace, name);
  }

  removeWorkspace(workspace: string): string[] {
    return this.files('DELETE FROM shared_versions WHERE workspace = ? RETURNING file', workspace);
  }

  private files(query: string, ...values: (string | number)[]): string[] {
    return this.sql
      .exec<{ file: string }>(query, ...values)
      .toArray()
      .map((r) => r.file);
  }
}
