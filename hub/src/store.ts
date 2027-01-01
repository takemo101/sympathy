import {
  type Access,
  type Activity,
  type Address,
  type AgentKind,
  type AgentOptions,
  type FileRef,
  type HistoryEntry,
  LIMITS,
  type Message,
  OWNER,
  type ProjectInfo,
  type ProjectStatus,
} from '../../shared/protocol.ts';

export type MessageState = 'queued' | 'running' | 'done';

export interface StoredMessage {
  readonly id: string;
  readonly kind: Message['kind'];
  readonly from: Address;
  readonly to: Address;
  readonly replyTo: string | null;
  readonly ok: boolean;
  readonly body: string;
  readonly hop: number;
  /** 連鎖の先頭の依頼の id */
  readonly root: string;
  readonly state: MessageState;
  readonly createdAt: number;
  readonly session: string | null;
  /** 依頼のとき、送り主が処理していたメッセージの id（持ち主の指示と CLI は null） */
  readonly cause: string | null;
  /** 添えた時点の控え。実体が消えても、名前は残す */
  readonly files: FileRef[];
  /** 画面から指示した人（`ADMIN` は空文字）。画面以外の発言も空 */
  readonly person: string;
}

/** 受信箱の 1 件。`reply` は返信（取り消しを含む）があるとき */
export interface HeldMessage extends StoredMessage {
  readonly reply: { readonly ok: boolean; readonly body: string } | null;
}

/** 一覧には本文と添付を載せない（100 件ぶんを読まない） */
export type MessageSummary = Omit<Message, 'body' | 'files' | 'person'> & { readonly state: MessageState };

/** 宛先への依頼の 1 件（本文は冒頭だけ）。`ok` は返信の結果で、返信がなければ null */
export interface RecentRequest {
  readonly id: string;
  readonly from: string;
  readonly excerpt: string;
  readonly state: MessageState;
  readonly ok: boolean | null;
  readonly createdAt: number;
}

export interface MachineRow {
  readonly name: string;
  readonly createdAt: number;
  /** 常駐の版。一度も register していなければ null */
  readonly version: string | null;
  readonly connectedAt: number | null;
  readonly disconnectedAt: number | null;
  /** 切断した時点の最終応答 */
  readonly lastSeenAt: number | null;
  /** セッションの外で、他の端末へ依頼してよいか */
  readonly reach: boolean;
  /** いまのキーになった時刻 */
  readonly keyAt: number;
  /** キーを入れ替える間隔（日）。0 は自動で入れ替えない */
  readonly rotateDays: number;
  /** この端末から、ワークスペースとセッションを作り、設定を変えてよいか */
  readonly manage: boolean;
  /** 持ち主。管理者は空文字 */
  readonly owner: string;
}

export type ProjectRow = ProjectInfo & ProjectStatus & { readonly machine: string };

export type ConnectionKind = 'connected' | 'disconnected' | 'replaced' | 'revoked' | 'rotated' | 'rekeyed';

export interface ConnectionEvent {
  readonly machine: string;
  readonly kind: ConnectionKind;
  readonly at: number;
}

export type LoginResult = 'ok' | 'denied' | 'blocked';

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_FAILURES = 5;
const EVENTS = 100;

/** 持ち主は機械を持たない。空の名前は機械に使えないので、端末の宛先と重ならない */
export const OWNER_ADDRESS: Address = { machine: '', project: OWNER };

export const formatAddress = (a: Address): string => (a.project === OWNER ? OWNER : `${a.machine}/${a.project}`);

export const toWire = (m: StoredMessage, person: string | null): Message => ({
  id: m.id,
  kind: m.kind,
  from: formatAddress(m.from),
  to: formatAddress(m.to),
  replyTo: m.replyTo,
  ok: m.ok,
  body: m.body,
  hop: m.hop,
  createdAt: m.createdAt,
  session: m.session,
  files: m.files,
  person,
});

/** 後の回が添付を知れるように、添える履歴の本文の先頭に名前を足す（長い本文は後ろが切れる） */
function withFileNames(body: string, files: readonly FileRef[]): string {
  if (files.length === 0) return body;
  const note = `（添付：${files.map((f) => f.name).join('、')}）`;
  return body === '' ? note : `${note}\n${body}`;
}

type Row = {
  id: string;
  kind: Message['kind'];
  from_machine: string;
  from_project: string;
  to_machine: string;
  to_project: string;
  reply_to: string | null;
  ok: number;
  body: string;
  hop: number;
  root: string;
  state: MessageState;
  created_at: number;
  session: string | null;
  cause: string | null;
  files: string;
  person: string;
};

const toMessage = (r: Row): StoredMessage => ({
  id: r.id,
  kind: r.kind,
  from: { machine: r.from_machine, project: r.from_project },
  to: { machine: r.to_machine, project: r.to_project },
  replyTo: r.reply_to,
  ok: r.ok === 1,
  body: r.body,
  hop: r.hop,
  root: r.root,
  state: r.state,
  createdAt: r.created_at,
  session: r.session,
  cause: r.cause,
  // このハブが書いた JSON なので、読み直さずに使う
  files: JSON.parse(r.files) as FileRef[],
  person: r.person,
});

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
  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL,
    from_machine TEXT NOT NULL, from_project TEXT NOT NULL,
    to_machine TEXT NOT NULL, to_project TEXT NOT NULL,
    reply_to TEXT, ok INTEGER NOT NULL, body TEXT NOT NULL, hop INTEGER NOT NULL, root TEXT NOT NULL,
    state TEXT NOT NULL, created_at INTEGER NOT NULL, done_at INTEGER, started_at INTEGER, session TEXT, cause TEXT,
    files TEXT NOT NULL, person TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS messages_cause ON messages (cause) WHERE cause IS NOT NULL;
  CREATE INDEX IF NOT EXISTS messages_session ON messages (session) WHERE session IS NOT NULL;
  CREATE INDEX IF NOT EXISTS messages_open ON messages (to_machine, to_project) WHERE state != 'done';
  CREATE INDEX IF NOT EXISTS messages_root ON messages (root);
  CREATE INDEX IF NOT EXISTS messages_reply ON messages (reply_to) WHERE reply_to IS NOT NULL;
  CREATE INDEX IF NOT EXISTS messages_done ON messages (done_at) WHERE done_at IS NOT NULL;
  -- 失効した端末の名前。過去の依頼は名前で残るので、同じ持ち主だけが使い直せる
  CREATE TABLE IF NOT EXISTS retired_machines (name TEXT PRIMARY KEY, owner TEXT NOT NULL);
  -- 受信箱の依頼（F26）。配らずに、端末が取り出すのを待つ
  CREATE TABLE IF NOT EXISTS held (id TEXT PRIMARY KEY);
  CREATE TABLE IF NOT EXISTS login_failures (ip TEXT NOT NULL, at INTEGER NOT NULL);
`;

/** Durable Object の SQLite。配達の規則は持たず、読み書きだけをする */
export class Store {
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

  insert(m: StoredMessage): void {
    this.sql.exec(
      `INSERT INTO messages (id, kind, from_machine, from_project, to_machine, to_project, reply_to, ok, body, hop, root,
         state, created_at, done_at, session, cause, files, person)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      m.id,
      m.kind,
      m.from.machine,
      m.from.project,
      m.to.machine,
      m.to.project,
      m.replyTo,
      m.ok ? 1 : 0,
      m.body,
      m.hop,
      m.root,
      m.state,
      m.createdAt,
      m.state === 'done' ? m.createdAt : null,
      m.session,
      m.cause,
      JSON.stringify(m.files),
      m.person,
    );
  }

  hold(id: string): void {
    this.sql.exec('INSERT INTO held (id) VALUES (?)', id);
  }

  isHeld(id: string): boolean {
    return this.sql.exec('SELECT 1 FROM held WHERE id = ?', id).toArray().length > 0;
  }

  /** その宛先の受信箱の未完了の数 */
  heldCount(to: Address): number {
    return this.sql
      .exec<{ n: number }>(
        `SELECT COUNT(*) AS n FROM held h JOIN messages m ON m.id = h.id
         WHERE m.to_machine = ? AND m.to_project = ? AND m.state != 'done'`,
        to.machine,
        to.project,
      )
      .one().n;
  }

  /** その端末の受信箱の未完了。古い順（切れるのは新しい方で、片付ければ出る） */
  heldOpen(machine: string, project: string | null, limit: number): StoredMessage[] {
    return this.sql
      .exec<Row>(
        `SELECT m.* FROM held h JOIN messages m ON m.id = h.id
         WHERE m.to_machine = ? AND (? IS NULL OR m.to_project = ?) AND m.state != 'done'
         ORDER BY m.rowid LIMIT ?`,
        machine,
        project,
        project,
        limit,
      )
      .toArray()
      .map(toMessage);
  }

  /** 画面の一覧の順：未完了が先、その中は新しい順。見えるかで絞ってから数えるので、1 件ずつ返す */
  *heldAll(): Generator<HeldMessage> {
    const rows = this.sql.exec<Row & { reply_ok: number | null; reply_body: string | null }>(
      `SELECT m.*, r.ok AS reply_ok, r.body AS reply_body FROM held h JOIN messages m ON m.id = h.id
       LEFT JOIN messages r ON r.reply_to = m.id AND r.kind = 'reply'
       ORDER BY m.state = 'done', m.rowid DESC`,
    );
    for (const { reply_ok, reply_body, ...row } of rows) {
      const reply = reply_ok === null ? null : { ok: reply_ok === 1, body: reply_body ?? '' };
      yield { ...toMessage(row), reply };
    }
  }

  /** そのセッションの発言に添えられたファイルの ID */
  fileIdsIn(sessions: readonly string[]): Set<string> {
    const rows = this.sql
      .exec<{ files: string }>(
        "SELECT files FROM messages WHERE session IN (SELECT value FROM json_each(?)) AND files != '[]'",
        JSON.stringify(sessions),
      )
      .toArray();
    return new Set(rows.flatMap((r) => (JSON.parse(r.files) as FileRef[]).map((f) => f.id)));
  }

  /** セッションの新しい方から `limit` 件を、古い順で返す */
  sessionMessages(session: string, limit: number): StoredMessage[] {
    return this.sql
      .exec<Row>('SELECT * FROM messages WHERE session = ? ORDER BY rowid DESC LIMIT ?', session, limit)
      .toArray()
      .reverse()
      .map(toMessage);
  }

  /** 画面からの同じ指示を受けた、ほかの宛先。同じ指示の依頼は、連鎖の起点（`root`）を共有する */
  alsoSentTo(root: string, id: string): string[] {
    return this.sql
      .exec<{ to_machine: string; to_project: string }>(
        "SELECT to_machine, to_project FROM messages WHERE root = ? AND id != ? AND from_machine = ? AND kind = 'request' ORDER BY rowid",
        root,
        id,
        OWNER_ADDRESS.machine,
      )
      .toArray()
      .map((r) => formatAddress({ machine: r.to_machine, project: r.to_project }));
  }

  /** `id` より前の同じセッションの発言のうち、`to` が送っても受けてもいないもの（新しい順） */
  historyBefore(session: string, id: string, to: Address): HistoryEntry[] {
    return this.sql
      .exec<Pick<Row, 'from_machine' | 'from_project' | 'to_machine' | 'to_project' | 'body' | 'files'>>(
        `SELECT from_machine, from_project, to_machine, to_project, body, files FROM messages
         WHERE session = ? AND rowid < (SELECT MIN(rowid) FROM messages WHERE id = ? OR root = ?)
           AND NOT (from_machine = ? AND from_project = ?) AND NOT (to_machine = ? AND to_project = ?)
           -- メンションで届く依頼の本文は、送り主の回答と同じ。二重に添えない
           AND COALESCE(reply_to, '') != COALESCE((SELECT cause FROM messages WHERE id = ?), '-')
         ORDER BY rowid DESC LIMIT ?`,
        session,
        id,
        id,
        to.machine,
        to.project,
        to.machine,
        to.project,
        id,
        LIMITS.historyItems,
      )
      .toArray()
      .map((r) => ({
        from: formatAddress({ machine: r.from_machine, project: r.from_project }),
        to: formatAddress({ machine: r.to_machine, project: r.to_project }),
        body: withFileNames(r.body, JSON.parse(r.files) as FileRef[]),
      }));
  }

  message(id: string): StoredMessage | null {
    const row = this.sql.exec<Row>('SELECT * FROM messages WHERE id = ?', id).toArray()[0];
    return row === undefined ? null : toMessage(row);
  }

  /** この機械宛ての未完了（作成順） */
  unfinished(machine: string): StoredMessage[] {
    return this.sql
      .exec<Row>("SELECT * FROM messages WHERE to_machine = ? AND state != 'done' ORDER BY rowid", machine)
      .toArray()
      .map(toMessage);
  }

  pendingCount(to: Address): number {
    return this.sql
      .exec<{ n: number }>(
        // 受信箱は別の上限（たまっても、ふつうの依頼を断らない）
        "SELECT COUNT(*) AS n FROM messages WHERE to_machine = ? AND to_project = ? AND state != 'done' AND id NOT IN (SELECT id FROM held)",
        to.machine,
        to.project,
      )
      .one().n;
  }

  chainRequestCount(root: string): number {
    return this.sql
      .exec<{ n: number }>("SELECT COUNT(*) AS n FROM messages WHERE root = ? AND kind = 'request'", root)
      .one().n;
  }

  markRunning(id: string, machine: string, now: number): void {
    this.sql.exec(
      "UPDATE messages SET state = 'running', started_at = ? WHERE id = ? AND to_machine = ? AND state = 'queued'",
      now,
      id,
      machine,
    );
  }

  markDone(id: string, now: number): void {
    this.sql.exec("UPDATE messages SET state = 'done', done_at = ? WHERE id = ?", now, id);
  }

  /** `sessions` を渡すと、そのセッションの発言だけ */
  latest(limit: number, sessions: readonly string[] | null): MessageSummary[] {
    return this.sql
      .exec<Omit<Row, 'body' | 'root' | 'files' | 'person'>>(
        `SELECT id, kind, from_machine, from_project, to_machine, to_project, reply_to, ok, hop, state, created_at,
           session, cause
         FROM messages WHERE ? IS NULL OR session IN (SELECT value FROM json_each(?)) ORDER BY rowid DESC LIMIT ?`,
        sessions === null ? null : '',
        JSON.stringify(sessions ?? []),
        limit,
      )
      .toArray()
      .map((r) => {
        const {
          body: _,
          root: __,
          files: ___,
          cause: ____,
          person: _____,
          from,
          to,
          ...rest
        } = toMessage({ ...r, body: '', root: '', files: '[]', person: '' });
        return { ...rest, from: formatAddress(from), to: formatAddress(to) };
      });
  }

  /** この宛先への依頼。新しい順 */
  requestsTo(to: Address, limit: number, sessions: readonly string[] | null): RecentRequest[] {
    return this.sql
      .exec<{
        id: string;
        from_machine: string;
        from_project: string;
        excerpt: string;
        state: MessageState;
        ok: number | null;
        created_at: number;
      }>(
        `SELECT m.id, m.from_machine, m.from_project, substr(m.body, 1, 200) AS excerpt, m.state,
           (SELECT r.ok FROM messages r WHERE r.reply_to = m.id) AS ok, m.created_at
         FROM messages m WHERE m.kind = 'request' AND m.to_machine = ? AND m.to_project = ?
           AND (? IS NULL OR m.session IS NULL OR m.session IN (SELECT value FROM json_each(?)))
         ORDER BY m.rowid DESC LIMIT ?`,
        to.machine,
        to.project,
        sessions === null ? null : '',
        JSON.stringify(sessions ?? []),
        limit,
      )
      .toArray()
      .map((r) => ({
        id: r.id,
        from: formatAddress({ machine: r.from_machine, project: r.from_project }),
        excerpt: r.excerpt,
        state: r.state,
        ok: r.ok === null ? null : r.ok === 1,
        createdAt: r.created_at,
      }));
  }

  /** その端末あて・発の、セッションでない発言に、そのファイルが添えられているか（セッションは、参加で決める） */
  refersTo(machine: string, file: string): boolean {
    const rows = this.sql.exec(
      `SELECT 1 FROM messages, json_each(messages.files) f
       WHERE session IS NULL AND (to_machine = ? OR from_machine = ?) AND json_extract(f.value, '$.id') = ?
       LIMIT 1`,
      machine,
      machine,
      file,
    );
    return rows.toArray().length > 0;
  }

  counts(): Record<MessageState, number> {
    const counts: Record<MessageState, number> = { queued: 0, running: 0, done: 0 };
    const rows = this.sql.exec<{ state: MessageState; n: number }>(
      'SELECT state, COUNT(*) AS n FROM messages GROUP BY state',
    );
    for (const row of rows) counts[row.state] = row.n;
    return counts;
  }

  /** この機械が送った未完了の依頼を消し、取り消しを伝える相手を返す */
  deleteOpenRequestsFrom(machine: string): { id: string; to_machine: string }[] {
    return this.sql
      .exec<{ id: string; to_machine: string }>(
        "DELETE FROM messages WHERE from_machine = ? AND kind = 'request' AND state != 'done' RETURNING id, to_machine",
        machine,
      )
      .toArray();
  }

  /** そのメッセージの処理中に、送り主が送った依頼の宛先 */
  sentWhile(cause: string): Set<string> {
    const rows = this.sql.exec<{ to_machine: string; to_project: string }>(
      'SELECT to_machine, to_project FROM messages WHERE cause = ?',
      cause,
    );
    return new Set(rows.toArray().map((r) => formatAddress({ machine: r.to_machine, project: r.to_project })));
  }

  /** セッションの、まだ終わっていないもの（古い順） */
  openIn(sessions: readonly string[]): { id: string; to: Address; running: boolean; startedAt: number | null }[] {
    return this.sql
      .exec<{ id: string; to_machine: string; to_project: string; state: MessageState; started_at: number | null }>(
        `SELECT id, to_machine, to_project, state, started_at FROM messages
         WHERE session IN (SELECT value FROM json_each(?)) AND state != 'done' ORDER BY rowid`,
        JSON.stringify(sessions),
      )
      .toArray()
      .map((r) => ({
        id: r.id,
        to: { machine: r.to_machine, project: r.to_project },
        running: r.state === 'running',
        startedAt: r.started_at,
      }));
  }

  countIn(sessions: readonly string[]): number {
    return this.sql
      .exec<{ n: number }>(
        'SELECT COUNT(*) AS n FROM messages WHERE session IN (SELECT value FROM json_each(?))',
        JSON.stringify(sessions),
      )
      .one().n;
  }

  deleteSessions(sessions: readonly string[]): void {
    this.sql.exec('DELETE FROM messages WHERE session IN (SELECT value FROM json_each(?))', JSON.stringify(sessions));
  }

  /** どれかの発言に添えてあるファイルの ID */
  referencedFileIds(): Set<string> {
    const rows = this.sql.exec<{ files: string }>("SELECT files FROM messages WHERE files != '[]'").toArray();
    return new Set(rows.flatMap((r) => (JSON.parse(r.files) as FileRef[]).map((f) => f.id)));
  }

  deleteMessage(id: string): void {
    this.sql.exec('DELETE FROM messages WHERE id = ?', id);
  }

  purgeDone(before: number): void {
    // セッションの発言は、持ち主が画面で見る記録なので残す
    this.sql.exec('DELETE FROM messages WHERE session IS NULL AND done_at IS NOT NULL AND done_at < ?', before);
    this.sql.exec('DELETE FROM held WHERE id NOT IN (SELECT id FROM messages)');
  }

  /** 判定と失敗の記録を 1 回で行う（並行した試行で上限を超えさせない） */
  loginAttempt(ip: string, valid: boolean, now: number): LoginResult {
    this.sql.exec('DELETE FROM login_failures WHERE at <= ?', now - LOGIN_WINDOW_MS);
    const { n } = this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM login_failures WHERE ip = ?', ip).one();
    if (n >= LOGIN_FAILURES) return 'blocked';
    if (valid) return 'ok';
    this.sql.exec('INSERT INTO login_failures (ip, at) VALUES (?, ?)', ip, now);
    return 'denied';
  }
}
