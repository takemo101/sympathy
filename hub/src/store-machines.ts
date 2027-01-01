// 端末・プロジェクト・接続の記録の読み書き
import type {
  Access,
  Activity,
  Address,
  AgentKind,
  AgentOptions,
  ProjectInfo,
  ProjectStatus,
} from '../../shared/protocol.ts';
import {
  type ConnectionEvent,
  type ConnectionKind,
  formatAddress,
  type MachineRow,
  type ProjectRow,
} from './store-types.ts';

const EVENTS = 100;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS machines (
    name TEXT PRIMARY KEY, key_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL,
    version TEXT, connected_at INTEGER, disconnected_at INTEGER, last_seen_at INTEGER,
    reach INTEGER NOT NULL DEFAULT 0, key_at INTEGER NOT NULL DEFAULT 0, next_key_hash TEXT,
    rotate_days INTEGER NOT NULL DEFAULT 30, manage INTEGER NOT NULL DEFAULT 0, owner TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS projects (
    machine TEXT NOT NULL, name TEXT NOT NULL, agent TEXT NOT NULL, access TEXT NOT NULL, description TEXT NOT NULL,
    running INTEGER NOT NULL DEFAULT 0, queued INTEGER NOT NULL DEFAULT 0, since INTEGER, error TEXT,
    activity TEXT, options TEXT,
    PRIMARY KEY (machine, name)
  );
  CREATE TABLE IF NOT EXISTS connection_events (machine TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS connection_events_machine ON connection_events (machine);
  -- 失効した端末の名前。過去の依頼は名前で残るので、同じ持ち主だけが使い直せる
  CREATE TABLE IF NOT EXISTS retired_machines (name TEXT PRIMARY KEY, owner TEXT NOT NULL);
`;

/** Durable Object の SQLite。配達の規則は持たず、読み書きだけをする */
export class MachineStore {
  private readonly sql: SqlStorage;

  constructor(sql: SqlStorage) {
    this.sql = sql;
    sql.exec(SCHEMA);
  }

  machineByKeyHash(hash: string): string | null {
    const rows = this.sql.exec<{ name: string }>('SELECT name FROM machines WHERE key_hash = ?', hash).toArray();
    return rows[0]?.name ?? null;
  }

  hasMachine(name: string): boolean {
    return this.sql.exec('SELECT 1 FROM machines WHERE name = ?', name).toArray().length > 0;
  }

  machines(): MachineRow[] {
    return this.sql
      .exec<{
        name: string;
        created_at: number;
        version: string | null;
        connected_at: number | null;
        disconnected_at: number | null;
        last_seen_at: number | null;
        reach: number;
        key_at: number;
        rotate_days: number;
        manage: number;
        owner: string;
      }>(
        `SELECT name, created_at, version, connected_at, disconnected_at, last_seen_at, reach, key_at, rotate_days,
           manage, owner
         FROM machines ORDER BY name`,
      )
      .toArray()
      .map((r) => ({
        name: r.name,
        createdAt: r.created_at,
        version: r.version,
        connectedAt: r.connected_at,
        disconnectedAt: r.disconnected_at,
        lastSeenAt: r.last_seen_at,
        reach: r.reach === 1,
        keyAt: r.key_at || r.created_at,
        rotateDays: r.rotate_days,
        manage: r.manage === 1,
        owner: r.owner,
      }));
  }

  /** 次のキーのハッシュを預かる。いまのキーは、次のキーが使われるまで有効 */
  setNextKey(machine: string, hash: string): void {
    this.sql.exec('UPDATE machines SET next_key_hash = ? WHERE name = ?', hash, machine);
  }

  /** 次のキーが使われたら、それをいまのキーにして、その機械の名前を返す */
  promoteKey(hash: string, now: number): string | null {
    const rows = this.sql.exec<{ name: string }>(
      `UPDATE machines SET key_hash = next_key_hash, next_key_hash = NULL, key_at = ? WHERE next_key_hash = ?
       RETURNING name`,
      now,
      hash,
    );
    return rows.toArray()[0]?.name ?? null;
  }

  /** 持ち主の再発行：前のキーも、預かった次のキーも、すぐ無効になる。機械がなければ false */
  replaceKey(machine: string, hash: string, now: number): boolean {
    const rows = this.sql.exec(
      'UPDATE machines SET key_hash = ?, next_key_hash = NULL, key_at = ? WHERE name = ? RETURNING name',
      hash,
      now,
      machine,
    );
    return rows.toArray().length > 0;
  }

  rotateDays(machine: string): number {
    const rows = this.sql.exec<{ rotate_days: number }>('SELECT rotate_days FROM machines WHERE name = ?', machine);
    return rows.toArray()[0]?.rotate_days ?? 0;
  }

  setRotateDays(machine: string, days: number): boolean {
    const rows = this.sql.exec('UPDATE machines SET rotate_days = ? WHERE name = ? RETURNING name', days, machine);
    return rows.toArray().length > 0;
  }

  /** 端末の持ち主。端末がなければ null */
  ownerOf(machine: string): string | null {
    const rows = this.sql.exec<{ owner: string }>('SELECT owner FROM machines WHERE name = ?', machine);
    return rows.toArray()[0]?.owner ?? null;
  }

  mayManage(machine: string): boolean {
    return this.sql.exec('SELECT 1 FROM machines WHERE name = ? AND manage = 1', machine).toArray().length > 0;
  }

  setManage(machine: string, manage: boolean): boolean {
    return this.sql.exec('UPDATE machines SET manage = ? WHERE name = ?', manage ? 1 : 0, machine).rowsWritten > 0;
  }

  mayReach(machine: string): boolean {
    return this.sql.exec('SELECT 1 FROM machines WHERE name = ? AND reach = 1', machine).toArray().length > 0;
  }

  setReach(machine: string, reach: boolean): boolean {
    const changed = this.sql.exec(
      'UPDATE machines SET reach = ? WHERE name = ? RETURNING name',
      reach ? 1 : 0,
      machine,
    );
    return changed.toArray().length > 0;
  }

  markConnected(machine: string, now: number): void {
    this.sql.exec('UPDATE machines SET connected_at = ?, disconnected_at = NULL WHERE name = ?', now, machine);
  }

  /** `lastSeen` がなければ（一度も ping がない）接続開始を最終応答にする */
  markDisconnected(machine: string, now: number, lastSeen: number | null): void {
    this.sql.exec(
      'UPDATE machines SET disconnected_at = ?, last_seen_at = COALESCE(?, connected_at) WHERE name = ?',
      now,
      lastSeen,
      machine,
    );
  }

  setVersion(machine: string, version: string): void {
    this.sql.exec('UPDATE machines SET version = ? WHERE name = ?', version, machine);
  }

  setStatus(machine: string, projects: readonly ProjectStatus[]): void {
    for (const p of projects) {
      this.sql.exec(
        'UPDATE projects SET running = ?, queued = ?, since = ?, error = ?, activity = ? WHERE machine = ? AND name = ?',
        p.running ? 1 : 0,
        p.queued,
        p.since,
        p.error,
        p.activity,
        machine,
        p.name,
      );
    }
  }

  /** 機械ごとに新しい 100 件を残す（切れ続ける 1 台が、他の機械の履歴を消さない） */
  recordEvent(machine: string, kind: ConnectionKind, now: number): void {
    this.sql.exec('INSERT INTO connection_events (machine, kind, at) VALUES (?, ?, ?)', machine, kind, now);
    this.sql.exec(
      `DELETE FROM connection_events WHERE machine = ? AND rowid NOT IN
         (SELECT rowid FROM connection_events WHERE machine = ? ORDER BY rowid DESC LIMIT ?)`,
      machine,
      machine,
      EVENTS,
    );
  }

  latestEvents(): ConnectionEvent[] {
    return this.sql
      .exec<{ machine: string; kind: ConnectionKind; at: number }>(
        'SELECT machine, kind, at FROM connection_events ORDER BY rowid DESC LIMIT ?',
        EVENTS,
      )
      .toArray();
  }

  /** 同じ名前があれば足さずに false */
  addMachine(name: string, keyHash: string, now: number, owner: string): boolean {
    if (this.hasMachine(name)) return false;
    const retired = this.sql.exec<{ owner: string }>('SELECT owner FROM retired_machines WHERE name = ?', name);
    const before = retired.toArray()[0];
    if (before !== undefined && before.owner !== owner) return false;
    this.sql.exec(
      'INSERT INTO machines (name, key_hash, created_at, key_at, owner) VALUES (?, ?, ?, ?, ?)',
      name,
      keyHash,
      now,
      now,
      owner,
    );
    return true;
  }

  removeMachine(name: string): boolean {
    this.sql.exec('INSERT OR REPLACE INTO retired_machines SELECT name, owner FROM machines WHERE name = ?', name);
    this.sql.exec('DELETE FROM projects WHERE machine = ?', name);
    return this.sql.exec('DELETE FROM machines WHERE name = ? RETURNING name', name).toArray().length > 0;
  }

  replaceProjects(machine: string, projects: readonly ProjectInfo[]): void {
    this.sql.exec('DELETE FROM projects WHERE machine = ?', machine);
    for (const p of projects) {
      this.sql.exec(
        'INSERT INTO projects (machine, name, agent, access, description) VALUES (?, ?, ?, ?, ?)',
        machine,
        p.name,
        p.agent,
        p.access,
        p.description,
      );
    }
  }

  hasProject(address: Address): boolean {
    const found = this.sql.exec(
      'SELECT 1 FROM projects WHERE machine = ? AND name = ?',
      address.machine,
      address.project,
    );
    return found.toArray().length > 0;
  }

  projects(): ProjectRow[] {
    return this.sql
      .exec<{
        machine: string;
        name: string;
        agent: AgentKind;
        access: Access;
        description: string;
        running: number;
        queued: number;
        since: number | null;
        error: string | null;
        activity: Activity | null;
      }>(
        `SELECT machine, name, agent, access, description, running, queued, since, error, activity FROM projects
         ORDER BY machine, name`,
      )
      .toArray()
      .map((r) => ({ ...r, running: r.running === 1 }));
  }

  setOptions(machine: string, project: string, options: AgentOptions): void {
    this.sql.exec(
      'UPDATE projects SET options = ? WHERE machine = ? AND name = ?',
      JSON.stringify(options),
      machine,
      project,
    );
  }

  /** 宛先ごとの、モデルと思考の深さの選択肢（届いたものだけ） */
  options(): Record<string, AgentOptions> {
    const rows = this.sql.exec<{ machine: string; name: string; options: string }>(
      'SELECT machine, name, options FROM projects WHERE options IS NOT NULL',
    );
    // このハブが検査してから書いた JSON なので、読み直さずに使う
    return Object.fromEntries(
      rows.toArray().map((r) => [formatAddress({ machine: r.machine, project: r.name }), JSON.parse(r.options)]),
    );
  }
}
