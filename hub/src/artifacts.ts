// 共有アーティファクトの保管（F21）：ワークスペースの HTML（版を残す）と、皆で共有する状態。
// 30 日で消えるファイルと違い、消すまで残る
import type { ArtifactDb } from './artifact-db.ts';

export interface Artifact {
  readonly id: string;
  readonly workspace: string;
  readonly name: string;
  /** 最新の版の番号 */
  readonly version: number;
  /** 外部との通信を許可した版（F22）。許可していなければ null */
  readonly network: number | null;
  readonly updatedAt: number;
}

export interface ArtifactVersion {
  readonly version: number;
  /** 作った人か端末の呼び名 */
  readonly by: string;
  readonly at: number;
}

/** 状態。値は JSON の文字列のまま持つ */
export interface ArtifactState {
  readonly revision: number;
  readonly entries: [string, string][];
}

/** アーティファクトの名前の文字数の上限 */
export const ARTIFACT_NAME_MAX = 80;

/** 受け取った名前の整え方。端末の口と画面で同じにする */
export const artifactName = (name: string): string => name.trim().slice(0, ARTIFACT_NAME_MAX);

/** 状態の応答の JSON。値は保管した JSON の文字列なので、そのまま組み立てる */
export function stateJson(revision: number, entries: readonly (readonly string[])[]): string {
  const fields = entries.map(([key, value]) => `${JSON.stringify(key)}:${value}`).join(',');
  return `{"revision":${revision},"state":{${fields}}}`;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS artifacts (
    id TEXT PRIMARY KEY, workspace TEXT NOT NULL, name TEXT NOT NULL, updated_at INTEGER NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS artifacts_workspace ON artifacts (workspace);
  CREATE TABLE IF NOT EXISTS artifact_versions (
    artifact TEXT NOT NULL, version INTEGER NOT NULL, html TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL,
    PRIMARY KEY (artifact, version)
  );
  CREATE TABLE IF NOT EXISTS artifact_state (
    artifact TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (artifact, key)
  );
  -- 外部との通信を許可した版。旧い表（artifact_network）の許可は、共有ファイルを読める前に出したものなので引き継がない
  DROP TABLE IF EXISTS artifact_network;
  CREATE TABLE IF NOT EXISTS artifact_allowed (artifact TEXT PRIMARY KEY, version INTEGER NOT NULL);
  -- アプリからの送信先の初期値：作ったセッションか、前回送ったセッション
  CREATE TABLE IF NOT EXISTS artifact_session (artifact TEXT PRIMARY KEY, session TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS artifact_errors (
    artifact TEXT NOT NULL, text TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (artifact, text)
  );
`;

type Row = { id: string; workspace: string; name: string; updated_at: number; version: number; network: number | null };

const SELECT = `SELECT a.id, a.workspace, a.name, a.updated_at,
    (SELECT MAX(version) FROM artifact_versions v WHERE v.artifact = a.id) AS version,
    (SELECT version FROM artifact_allowed n WHERE n.artifact = a.id) AS network
  FROM artifacts a`;

const toArtifact = (r: Row): Artifact => ({
  id: r.id,
  workspace: r.workspace,
  name: r.name,
  version: r.version,
  network: r.network,
  updatedAt: r.updated_at,
});

/** 開いた画面で起きたエラー。最新の版の分だけを残す */
export interface ArtifactError {
  readonly text: string;
  readonly by: string;
  readonly at: number;
}

export class ArtifactStore {
  private readonly sql: SqlStorage;
  private readonly records: ArtifactDb;

  /** `records` は、そのアーティファクトの表。消すときに、一緒に消す */
  constructor(sql: SqlStorage, records: ArtifactDb) {
    this.sql = sql;
    this.records = records;
    sql.exec(SCHEMA);
  }

  list(workspace: string): Artifact[] {
    return this.sql
      .exec<Row>(`${SELECT} WHERE a.workspace = ? ORDER BY a.updated_at DESC`, workspace)
      .toArray()
      .map(toArtifact);
  }

  find(id: string): Artifact | null {
    const row = this.sql.exec<Row>(`${SELECT} WHERE a.id = ?`, id).toArray()[0];
    return row === undefined ? null : toArtifact(row);
  }

  versions(id: string): ArtifactVersion[] {
    return this.sql
      .exec<{ version: number; by: string; at: number }>(
        'SELECT version, by, at FROM artifact_versions WHERE artifact = ? ORDER BY version DESC',
        id,
      )
      .toArray();
  }

  html(id: string, version: number): string | null {
    const rows = this.sql.exec<{ html: string }>(
      'SELECT html FROM artifact_versions WHERE artifact = ? AND version = ?',
      id,
      version,
    );
    return rows.toArray()[0]?.html ?? null;
  }

  /** 全部の版の HTML の合計（バイト） */
  used(): number {
    return this.sql
      .exec<{ n: number }>('SELECT COALESCE(SUM(LENGTH(CAST(html AS BLOB))), 0) AS n FROM artifact_versions')
      .one().n;
  }

  create(id: string, workspace: string, name: string, now: number): void {
    this.sql.exec(
      'INSERT INTO artifacts (id, workspace, name, updated_at) VALUES (?, ?, ?, ?)',
      id,
      workspace,
      name,
      now,
    );
  }

  /** 次の版を足して、番号を返す。古い版は `keep` 個まで残す */
  addVersion(id: string, html: string, by: string, now: number, keep: number): number {
    const version = (this.find(id)?.version ?? 0) + 1;
    this.sql.exec(
      'INSERT INTO artifact_versions (artifact, version, html, by, at) VALUES (?, ?, ?, ?, ?)',
      id,
      version,
      html,
      by,
      now,
    );
    this.sql.exec('DELETE FROM artifact_versions WHERE artifact = ? AND version <= ?', id, version - keep);
    this.sql.exec('DELETE FROM artifact_errors WHERE artifact = ?', id);
    this.sql.exec('UPDATE artifacts SET updated_at = ? WHERE id = ?', now, id);
    return version;
  }

  remove(id: string): void {
    this.records.remove(id);
    this.sql.exec('DELETE FROM artifact_state WHERE artifact = ?', id);
    this.sql.exec('DELETE FROM artifact_allowed WHERE artifact = ?', id);
    this.sql.exec('DELETE FROM artifact_errors WHERE artifact = ?', id);
    this.sql.exec('DELETE FROM artifact_session WHERE artifact = ?', id);
    this.sql.exec('DELETE FROM artifact_versions WHERE artifact = ?', id);
    this.sql.exec('DELETE FROM artifacts WHERE id = ?', id);
  }

  removeWorkspace(workspace: string): void {
    for (const { id } of this.list(workspace)) this.remove(id);
  }

  /** 許可する版は 1 つだけ。null で取り消す */
  setNetwork(id: string, version: number | null): void {
    this.sql.exec('DELETE FROM artifact_allowed WHERE artifact = ?', id);
    if (version !== null) this.sql.exec('INSERT INTO artifact_allowed (artifact, version) VALUES (?, ?)', id, version);
  }

  setSession(id: string, session: string): void {
    this.sql.exec('INSERT OR REPLACE INTO artifact_session (artifact, session) VALUES (?, ?)', id, session);
  }

  session(id: string): string | null {
    const rows = this.sql
      .exec<{ session: string }>('SELECT session FROM artifact_session WHERE artifact = ?', id)
      .toArray();
    return rows[0]?.session ?? null;
  }

  /** 同じ文は 1 度だけ。`keep` 件を超えたら足さない */
  addError(id: string, text: string, by: string, now: number, keep: number): void {
    if (this.errors(id).length >= keep) return;
    this.sql.exec(
      'INSERT OR IGNORE INTO artifact_errors (artifact, text, by, at) VALUES (?, ?, ?, ?)',
      id,
      text,
      by,
      now,
    );
  }

  errors(id: string): ArtifactError[] {
    return this.sql
      .exec<{ text: string; by: string; at: number }>(
        'SELECT text, by, at FROM artifact_errors WHERE artifact = ? ORDER BY at',
        id,
      )
      .toArray();
  }

  revision(id: string): number {
    const rows = this.sql.exec<{ revision: number }>('SELECT revision FROM artifacts WHERE id = ?', id);
    return rows.toArray()[0]?.revision ?? 0;
  }

  state(id: string): ArtifactState {
    const entries = this.sql
      .exec<{ key: string; value: string }>('SELECT key, value FROM artifact_state WHERE artifact = ? ORDER BY key', id)
      .toArray()
      .map((r): [string, string] => [r.key, r.value]);
    return { revision: this.revision(id), entries };
  }

  /** その項目のほかの、項目の数と大きさ */
  others(id: string, key: string): { count: number; size: number } {
    return this.sql
      .exec<{ count: number; size: number }>(
        `SELECT COUNT(*) AS count, COALESCE(SUM(LENGTH(key) + LENGTH(value)), 0) AS size
         FROM artifact_state WHERE artifact = ? AND key <> ?`,
        id,
        key,
      )
      .one();
  }

  /** 表が変わった：開いている画面に取り直させる */
  touch(id: string): void {
    this.sql.exec('UPDATE artifacts SET revision = revision + 1 WHERE id = ?', id);
  }

  /** `value` が null なら消す。変えた後の番号を返す */
  set(id: string, key: string, value: string | null): number {
    if (value === null) this.sql.exec('DELETE FROM artifact_state WHERE artifact = ? AND key = ?', id, key);
    else this.sql.exec('INSERT OR REPLACE INTO artifact_state (artifact, key, value) VALUES (?, ?, ?)', id, key, value);
    this.sql.exec('UPDATE artifacts SET revision = revision + 1 WHERE id = ?', id);
    return this.revision(id);
  }
}
