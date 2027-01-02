// 招待した人と、招待リンクの保管（F20）。管理者は保管せず、設定の ADMIN_EMAIL で決める。
// 人の ID はメールアドレス。画面の内側では、管理者を空文字で表す（`ADMIN`）

/** 画面と端末の操作を、誰として行うか。`ADMIN` は管理者、ほかは招待された人のメールアドレス */
export type Person = string;
export const ADMIN: Person = '';

/** 招待された人が名乗る名前の文字数の上限 */
export const JOIN_NAME_MAX = 40;

export interface Member {
  readonly email: string;
  readonly name: string;
  /** 使えるワークスペース */
  readonly workspaces: string[];
}

export interface Invite {
  /** リンクの秘密の SHA-256。管理者が、どの招待かを指すのにも使う */
  readonly id: string;
  readonly workspaces: string[];
  readonly expiresAt: number;
  /** リンクを開いて参加を申し込んだ人。まだなら null */
  readonly claim: { readonly email: string; readonly name: string } | null;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS people (email TEXT PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS workspace_people (
    workspace TEXT NOT NULL, email TEXT NOT NULL, PRIMARY KEY (workspace, email)
  );
  CREATE TABLE IF NOT EXISTS invites (
    id TEXT PRIMARY KEY, workspaces TEXT NOT NULL, expires_at INTEGER NOT NULL, email TEXT, name TEXT
  );
`;

type InviteRow = { id: string; workspaces: string; expires_at: number; email: string | null; name: string | null };

const toInvite = (r: InviteRow): Invite => ({
  id: r.id,
  // このハブが書いた JSON なので、読み直さずに使う
  workspaces: JSON.parse(r.workspaces) as string[],
  expiresAt: r.expires_at,
  claim: r.email === null ? null : { email: r.email, name: r.name ?? r.email },
});

export class PeopleStore {
  private readonly sql: SqlStorage;

  constructor(sql: SqlStorage) {
    this.sql = sql;
    sql.exec(SCHEMA);
  }

  /** 招待された人の名前。いなければ null */
  name(email: string): string | null {
    const rows = this.sql.exec<{ name: string }>('SELECT name FROM people WHERE email = ?', email);
    return rows.toArray()[0]?.name ?? null;
  }

  list(): Member[] {
    return this.sql
      .exec<{ email: string; name: string }>('SELECT email, name FROM people ORDER BY name, email')
      .toArray()
      .map((p) => ({ ...p, workspaces: [...this.workspacesOf(p.email)] }));
  }

  workspacesOf(email: string): Set<string> {
    const rows = this.sql.exec<{ workspace: string }>('SELECT workspace FROM workspace_people WHERE email = ?', email);
    return new Set(rows.toArray().map((r) => r.workspace));
  }

  /** 人を足し、ワークスペースを足す。すでにいれば、名前はそのまま */
  add(email: string, name: string, workspaces: readonly string[]): void {
    this.sql.exec('INSERT OR IGNORE INTO people (email, name) VALUES (?, ?)', email, name);
    this.grant(email, workspaces);
  }

  setWorkspaces(email: string, workspaces: readonly string[]): void {
    this.sql.exec('DELETE FROM workspace_people WHERE email = ?', email);
    this.grant(email, workspaces);
  }

  private grant(email: string, workspaces: readonly string[]): void {
    for (const workspace of workspaces) {
      this.sql.exec('INSERT OR IGNORE INTO workspace_people (workspace, email) VALUES (?, ?)', workspace, email);
    }
  }

  remove(email: string): void {
    this.sql.exec('DELETE FROM workspace_people WHERE email = ?', email);
    this.sql.exec('DELETE FROM people WHERE email = ?', email);
  }

  removeWorkspace(workspace: string): void {
    this.sql.exec('DELETE FROM workspace_people WHERE workspace = ?', workspace);
  }

  createInvite(id: string, workspaces: readonly string[], expiresAt: number): void {
    this.sql.exec(
      'INSERT INTO invites (id, workspaces, expires_at) VALUES (?, ?, ?)',
      id,
      JSON.stringify(workspaces),
      expiresAt,
    );
  }

  invite(id: string, now: number): Invite | null {
    this.sql.exec('DELETE FROM invites WHERE expires_at <= ?', now);
    const rows = this.sql.exec<InviteRow>('SELECT * FROM invites WHERE id = ?', id);
    const row = rows.toArray()[0];
    return row === undefined ? null : toInvite(row);
  }

  invites(now: number): Invite[] {
    this.sql.exec('DELETE FROM invites WHERE expires_at <= ?', now);
    return this.sql.exec<InviteRow>('SELECT * FROM invites ORDER BY expires_at').toArray().map(toInvite);
  }

  /** 申し込みは 1 回だけ。申し込まれていれば false */
  claim(id: string, email: string, name: string): boolean {
    return (
      this.sql.exec('UPDATE invites SET email = ?, name = ? WHERE id = ? AND email IS NULL', email, name, id)
        .rowsWritten > 0
    );
  }

  removeInvite(id: string): void {
    this.sql.exec('DELETE FROM invites WHERE id = ?', id);
  }
}
