// 依頼と返信、受信箱（held）の読み書き
import { type Address, type FileRef, type HistoryEntry, LIMITS, type Message } from '../../shared/protocol.ts';
import {
  formatAddress,
  type HeldMessage,
  type MessageState,
  type MessageSummary,
  OWNER_ADDRESS,
  type RecentRequest,
  type StoredMessage,
} from './store-types.ts';

/** 後の回が添付を知れるように、添える履歴の本文の先頭に名前を足す（長い本文は後ろが切れる） */
function withFileNames(body: string, files: readonly FileRef[]): string {
  if (files.length === 0) return body;
  const note = `（添付：${files.map((f) => f.name).join('、')}）`;
  return body === '' ? note : `${note}\n${body}`;
}

const sender = (r: Pick<Row, 'from_machine' | 'from_project'>): Address => ({
  machine: r.from_machine,
  project: r.from_project,
});
const recipient = (r: Pick<Row, 'to_machine' | 'to_project'>): Address => ({
  machine: r.to_machine,
  project: r.to_project,
});

/** `files` の列は、このハブが書いた JSON なので、読み直さずに使う */
const parseFiles = (files: string): FileRef[] => JSON.parse(files) as FileRef[];

const fileIds = (rows: readonly Pick<Row, 'files'>[]): Set<string> =>
  new Set(rows.flatMap((r) => parseFiles(r.files).map((f) => f.id)));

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
  from: sender(r),
  to: recipient(r),
  replyTo: r.reply_to,
  ok: r.ok === 1,
  body: r.body,
  hop: r.hop,
  root: r.root,
  state: r.state,
  createdAt: r.created_at,
  session: r.session,
  cause: r.cause,
  files: parseFiles(r.files),
  person: r.person,
});

const SCHEMA = `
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
  -- 受信箱の依頼（F26）。配らずに、端末が取り出すのを待つ
  CREATE TABLE IF NOT EXISTS held (id TEXT PRIMARY KEY);
`;

/** Durable Object の SQLite。配達の規則は持たず、読み書きだけをする */
export class MessageStore {
  private readonly sql: SqlStorage;

  constructor(sql: SqlStorage) {
    this.sql = sql;
    sql.exec(SCHEMA);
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

  /** 受信箱の 1 件。受信箱のものでなければ null */
  heldMessage(id: string): StoredMessage | null {
    return this.isHeld(id) ? this.message(id) : null;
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
    const rows = this.sql.exec<{ files: string }>(
      "SELECT files FROM messages WHERE session IN (SELECT value FROM json_each(?)) AND files != '[]'",
      JSON.stringify(sessions),
    );
    return fileIds(rows.toArray());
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
      .map((r) => formatAddress(recipient(r)));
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
        from: formatAddress(sender(r)),
        to: formatAddress(recipient(r)),
        body: withFileNames(r.body, parseFiles(r.files)),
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
      .exec<Omit<Row, 'body' | 'root' | 'cause' | 'files' | 'person'>>(
        `SELECT id, kind, from_machine, from_project, to_machine, to_project, reply_to, ok, hop, state, created_at,
           session
         FROM messages WHERE ? IS NULL OR session IN (SELECT value FROM json_each(?)) ORDER BY rowid DESC LIMIT ?`,
        sessions === null ? null : '',
        JSON.stringify(sessions ?? []),
        limit,
      )
      .toArray()
      .map((r) => ({
        id: r.id,
        kind: r.kind,
        replyTo: r.reply_to,
        ok: r.ok === 1,
        hop: r.hop,
        state: r.state,
        createdAt: r.created_at,
        session: r.session,
        from: formatAddress(sender(r)),
        to: formatAddress(recipient(r)),
      }));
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
        from: formatAddress(sender(r)),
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
    return new Set(rows.toArray().map((r) => formatAddress(recipient(r))));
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
        to: recipient(r),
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
    return fileIds(this.sql.exec<{ files: string }>("SELECT files FROM messages WHERE files != '[]'").toArray());
  }

  deleteMessage(id: string): void {
    this.sql.exec('DELETE FROM messages WHERE id = ?', id);
  }

  purgeDone(before: number): void {
    // セッションの発言は、持ち主が画面で見る記録なので残す
    this.sql.exec('DELETE FROM messages WHERE session IS NULL AND done_at IS NOT NULL AND done_at < ?', before);
    this.sql.exec('DELETE FROM held WHERE id NOT IN (SELECT id FROM messages)');
  }
}
