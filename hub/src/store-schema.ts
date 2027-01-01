// Durable Object の SQLite の表。読み書きは、表のまとまりごとの store-*.ts がする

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

/** 読み書きを始める前に、一度だけ呼ぶ */
export function initSchema(sql: SqlStorage): void {
  sql.exec(SCHEMA);
}
