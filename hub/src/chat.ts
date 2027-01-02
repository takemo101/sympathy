import { type Address, type HistoryEntry, LIMITS, utf8Length, type WorkspaceRules } from '../../shared/protocol.ts';
import { formatAddress } from './store-types.ts';

export interface Workspace {
  readonly id: string;
  readonly name: string;
  /** 全員への指示 */
  readonly instructions: string;
}

/** 参加者ごとの振る舞い */
export type MemberRules = Pick<WorkspaceRules, 'role' | 'readOnly' | 'attach' | 'model' | 'effort'>;
/** セッションでの、モデルと思考の深さの上書き（空ならワークスペースの設定） */
export type ModelChoice = Pick<WorkspaceRules, 'model' | 'effort'>;
export type Member = Address & MemberRules;

export interface Session {
  readonly id: string;
  readonly title: string;
  /** 端末どうしの会話を許可しているか（F15） */
  readonly talk: boolean;
}

type SessionRow = { id: string; title: string; talk: number };
const toSession = (r: SessionRow): Session => ({ id: r.id, title: r.title, talk: r.talk === 1 });

const CUT = '…';

/** まだ名前のないセッションの表示。保管は空文字で、最初の指示で名前が付く */
export const UNTITLED = '新しいセッション';
const TITLE_CHARS = 30;

/** 指示の本文から、セッションの名前を作る。手がかりがなければ空 */
export function titleFrom(body: string): string {
  const line =
    body
      .replace(/```[\s\S]*?(```|$)/g, ' ')
      .replace(/(?<![A-Za-z0-9_.@-])@[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9_-]*/g, ' ')
      .split('\n')
      .map((text) => text.replace(/^[\s#>*-]+|[`*_]/g, '').trim())
      .find((text) => /[\p{L}\p{N}]/u.test(text)) ?? '';
  // 最初の文までにする。指示の頭の「、」は捨てる
  const sentence = (line.split(/[。！？]|[.!?](?=\s|$)/)[0] ?? '').replace(/^[、,\s]+/, '').trim();
  const chars = [...sentence];
  return chars.length > TITLE_CHARS ? `${chars.slice(0, TITLE_CHARS).join('')}${CUT}` : sentence;
}

/** UTF-8 で `bytes` バイトに収まるように、文字の途中で切らずに縮める */
function cut(text: string, bytes: number): string {
  const buffer = new Uint8Array(bytes - utf8Length(CUT));
  const { read } = new TextEncoder().encodeInto(text, buffer);
  return `${text.slice(0, read)}${CUT}`;
}

/** 新しい順の発言から、本文の合計が上限に入る分を、古い順にして返す。超える本文は切る */
export function fitHistory(newestFirst: readonly HistoryEntry[]): HistoryEntry[] {
  const fitted: HistoryEntry[] = [];
  let left: number = LIMITS.history;
  for (const entry of newestFirst) {
    const size = utf8Length(entry.body);
    if (size > left) {
      if (left > utf8Length(CUT)) fitted.push({ ...entry, body: cut(entry.body, left) });
      break;
    }
    fitted.push(entry);
    left -= size;
  }
  return fitted.reverse();
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, instructions TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS members (
    workspace TEXT NOT NULL, machine TEXT NOT NULL, project TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '', read_only INTEGER NOT NULL DEFAULT 0, attach INTEGER NOT NULL DEFAULT 1,
    model TEXT NOT NULL DEFAULT '', effort TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (workspace, machine, project)
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, workspace TEXT NOT NULL, title TEXT NOT NULL, talk INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS sessions_workspace ON sessions (workspace);
  CREATE TABLE IF NOT EXISTS session_models (
    session TEXT NOT NULL, machine TEXT NOT NULL, project TEXT NOT NULL, model TEXT NOT NULL, effort TEXT NOT NULL,
    PRIMARY KEY (session, machine, project)
  );
`;

/** ワークスペースとセッションの名前の長さの上限 */
export const NAME_MAX = 80;

/** 宛先が参加しているワークスペースと、そこでの役割 */
export interface Membership {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly readOnly: boolean;
}

const SELECT_WORKSPACE = 'SELECT id, name, instructions FROM workspaces';
/** 名前のないセッションは、`UNTITLED` を名前にして返す */
const SELECT_SESSION = "SELECT id, COALESCE(NULLIF(title, ''), ?) AS title, talk FROM sessions";

/** ワークスペースとセッションの保管（F12）。発言は `MessageStore` が持つ */
export class ChatStore {
  private readonly sql: SqlStorage;

  constructor(sql: SqlStorage) {
    this.sql = sql;
    sql.exec(SCHEMA);
  }

  workspaces(): Workspace[] {
    return this.sql
      .exec<{ id: string; name: string; instructions: string }>(`${SELECT_WORKSPACE} ORDER BY rowid`)
      .toArray();
  }

  workspace(id: string): Workspace | null {
    const rows = this.sql.exec<{ id: string; name: string; instructions: string }>(
      `${SELECT_WORKSPACE} WHERE id = ?`,
      id,
    );
    return rows.toArray()[0] ?? null;
  }

  hasWorkspace(id: string): boolean {
    return this.sql.exec('SELECT 1 FROM workspaces WHERE id = ?', id).toArray().length > 0;
  }

  createWorkspace(id: string, name: string): void {
    this.sql.exec('INSERT INTO workspaces (id, name) VALUES (?, ?)', id, name);
  }

  members(workspace: string): Member[] {
    return this.sql
      .exec<{
        machine: string;
        project: string;
        role: string;
        read_only: number;
        attach: number;
        model: string;
        effort: string;
      }>(
        `SELECT machine, project, role, read_only, attach, model, effort FROM members WHERE workspace = ?
         ORDER BY machine, project`,
        workspace,
      )
      .toArray()
      .map((r) => ({
        machine: r.machine,
        project: r.project,
        role: r.role,
        readOnly: r.read_only === 1,
        attach: r.attach === 1,
        model: r.model,
        effort: r.effort,
      }));
  }

  hasMember(workspace: string, address: Address): boolean {
    const found = this.sql.exec(
      'SELECT 1 FROM members WHERE workspace = ? AND machine = ? AND project = ?',
      workspace,
      address.machine,
      address.project,
    );
    return found.toArray().length > 0;
  }

  removeMember(workspace: string, { machine, project }: Address): void {
    this.sql.exec(
      'DELETE FROM members WHERE workspace = ? AND machine = ? AND project = ?',
      workspace,
      machine,
      project,
    );
  }

  /** 端末を失効したら、どのワークスペースからも抜く */
  removeMachine(machine: string): void {
    this.sql.exec('DELETE FROM members WHERE machine = ?', machine);
    this.sql.exec('DELETE FROM session_models WHERE machine = ?', machine);
  }

  /** 残る参加者の振る舞いは、そのまま */
  setMembers(workspace: string, members: readonly Address[]): void {
    const kept = new Set(members.map(formatAddress));
    for (const old of this.members(workspace)) {
      if (!kept.has(formatAddress(old))) this.removeMember(workspace, old);
    }
    for (const m of members) {
      this.sql.exec(
        'INSERT OR IGNORE INTO members (workspace, machine, project) VALUES (?, ?, ?)',
        workspace,
        m.machine,
        m.project,
      );
    }
  }

  setRules(workspace: string, instructions: string, members: readonly Member[]): void {
    this.sql.exec('UPDATE workspaces SET instructions = ? WHERE id = ?', instructions, workspace);
    for (const m of members) {
      this.sql.exec(
        `UPDATE members SET role = ?, read_only = ?, attach = ?, model = ?, effort = ?
         WHERE workspace = ? AND machine = ? AND project = ?`,
        m.role,
        m.readOnly ? 1 : 0,
        m.attach ? 1 : 0,
        m.model,
        m.effort,
        workspace,
        m.machine,
        m.project,
      );
    }
  }

  sessionModels(session: string): Record<string, ModelChoice> {
    const rows = this.sql.exec<{ machine: string; project: string; model: string; effort: string }>(
      'SELECT machine, project, model, effort FROM session_models WHERE session = ?',
      session,
    );
    return Object.fromEntries(rows.toArray().map((r) => [formatAddress(r), { model: r.model, effort: r.effort }]));
  }

  /** 空の指定は消す */
  setSessionModel(session: string, to: Address, choice: ModelChoice): void {
    this.sql.exec(
      'DELETE FROM session_models WHERE session = ? AND machine = ? AND project = ?',
      session,
      to.machine,
      to.project,
    );
    if (choice.model === '' && choice.effort === '') return;
    this.sql.exec(
      'INSERT INTO session_models (session, machine, project, model, effort) VALUES (?, ?, ?, ?, ?)',
      session,
      to.machine,
      to.project,
      choice.model,
      choice.effort,
    );
  }

  /** そのセッションで、その端末に適用する振る舞い。参加者から外れた後の配達は、いちばん狭くする */
  rulesFor(session: string, to: Address): WorkspaceRules {
    const row = this.sql
      .exec<{
        common: string;
        role: string | null;
        read_only: number | null;
        attach: number | null;
        model: string | null;
        effort: string | null;
      }>(
        `SELECT w.instructions AS common, m.role, m.read_only, m.attach,
           COALESCE(NULLIF(o.model, ''), m.model) AS model, COALESCE(NULLIF(o.effort, ''), m.effort) AS effort
         FROM sessions s JOIN workspaces w ON w.id = s.workspace
         LEFT JOIN members m ON m.workspace = w.id AND m.machine = ? AND m.project = ?
         LEFT JOIN session_models o ON o.session = s.id AND o.machine = m.machine AND o.project = m.project
         WHERE s.id = ?`,
        to.machine,
        to.project,
        session,
      )
      .toArray()[0];
    return {
      common: row?.common ?? '',
      role: row?.role ?? '',
      readOnly: row?.read_only == null || row.read_only === 1,
      attach: row?.attach === 1,
      model: row?.model ?? '',
      effort: row?.effort ?? '',
    };
  }

  membershipsOf({ machine, project }: Address): Membership[] {
    return this.sql
      .exec<{ id: string; name: string; role: string; read_only: number }>(
        `SELECT w.id, w.name, m.role, m.read_only FROM members m JOIN workspaces w ON w.id = m.workspace
         WHERE m.machine = ? AND m.project = ? ORDER BY w.rowid`,
        machine,
        project,
      )
      .toArray()
      .map((r) => ({ id: r.id, name: r.name, role: r.role, readOnly: r.read_only === 1 }));
  }

  /** 新しい順 */
  sessions(workspace: string): Session[] {
    return this.sql
      .exec<SessionRow>(`${SELECT_SESSION} WHERE workspace = ? ORDER BY rowid DESC`, UNTITLED, workspace)
      .toArray()
      .map(toSession);
  }

  session(workspace: string, id: string): Session | null {
    const rows = this.sql.exec<SessionRow>(`${SELECT_SESSION} WHERE id = ? AND workspace = ?`, UNTITLED, id, workspace);
    const row = rows.toArray()[0];
    return row === undefined ? null : toSession(row);
  }

  /** そのセッションのワークスペース。セッションがなければ null */
  workspaceOf(session: string): string | null {
    const rows = this.sql.exec<{ workspace: string }>('SELECT workspace FROM sessions WHERE id = ?', session);
    return rows.toArray()[0]?.workspace ?? null;
  }

  /** 会話を許可しているセッションなら、そのワークスペース */
  talkingWorkspace(session: string): string | null {
    const rows = this.sql.exec<{ workspace: string }>(
      'SELECT workspace FROM sessions WHERE id = ? AND talk = 1',
      session,
    );
    return rows.toArray()[0]?.workspace ?? null;
  }

  setTalk(session: string, talk: boolean): void {
    this.sql.exec('UPDATE sessions SET talk = ? WHERE id = ?', talk ? 1 : 0, session);
  }

  deleteSession(id: string): void {
    this.sql.exec('DELETE FROM session_models WHERE session = ?', id);
    this.sql.exec('DELETE FROM sessions WHERE id = ?', id);
  }

  deleteWorkspace(id: string): void {
    this.sql.exec('DELETE FROM session_models WHERE session IN (SELECT id FROM sessions WHERE workspace = ?)', id);
    this.sql.exec('DELETE FROM sessions WHERE workspace = ?', id);
    this.sql.exec('DELETE FROM members WHERE workspace = ?', id);
    this.sql.exec('DELETE FROM workspaces WHERE id = ?', id);
  }

  renameWorkspace(id: string, name: string): void {
    this.sql.exec('UPDATE workspaces SET name = ? WHERE id = ?', name, id);
  }

  renameSession(id: string, title: string): void {
    this.sql.exec('UPDATE sessions SET title = ? WHERE id = ?', title, id);
  }

  /** 名前のないセッションにだけ付ける */
  nameIfUntitled(id: string, title: string): void {
    this.sql.exec("UPDATE sessions SET title = ? WHERE id = ? AND title = ''", title, id);
  }

  /** まだ名前のないセッション（何も送っていないもの）の ID */
  untitled(workspace: string): string | null {
    const rows = this.sql.exec<{ id: string }>(
      "SELECT id FROM sessions WHERE workspace = ? AND title = '' ORDER BY rowid DESC LIMIT 1",
      workspace,
    );
    return rows.toArray()[0]?.id ?? null;
  }

  createSession(id: string, workspace: string, title: string): void {
    this.sql.exec('INSERT INTO sessions (id, workspace, title) VALUES (?, ?, ?)', id, workspace, title);
  }
}
