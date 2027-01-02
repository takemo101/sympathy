-- 配備した版のハブの表（schema.test.ts が、ここからの更新を確かめる）
CREATE TABLE admin_keys (hash TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL, used_at INTEGER);
CREATE TABLE artifact_errors (
    artifact TEXT NOT NULL, text TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (artifact, text)
  );
CREATE TABLE artifact_network (artifact TEXT PRIMARY KEY, version INTEGER NOT NULL);
CREATE TABLE artifact_allowed (artifact TEXT PRIMARY KEY, version INTEGER NOT NULL);
CREATE TABLE artifact_records (
    artifact TEXT NOT NULL, collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY (artifact, collection, id)
  );
CREATE TABLE artifact_session (artifact TEXT PRIMARY KEY, session TEXT NOT NULL);
CREATE TABLE artifact_state (
    artifact TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (artifact, key)
  );
CREATE TABLE artifact_versions (
    artifact TEXT NOT NULL, version INTEGER NOT NULL, html TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL,
    PRIMARY KEY (artifact, version)
  );
CREATE TABLE artifacts (
    id TEXT PRIMARY KEY, workspace TEXT NOT NULL, name TEXT NOT NULL, updated_at INTEGER NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0
  );
CREATE TABLE connection_events (machine TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE files (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, size INTEGER NOT NULL, type TEXT NOT NULL,
    machine TEXT NOT NULL, project TEXT NOT NULL, created_at INTEGER NOT NULL, ready INTEGER NOT NULL DEFAULT 0,
    person TEXT NOT NULL DEFAULT ''
  );
CREATE TABLE held (id TEXT PRIMARY KEY);
CREATE TABLE invites (
    id TEXT PRIMARY KEY, workspaces TEXT NOT NULL, expires_at INTEGER NOT NULL, email TEXT, name TEXT
  );
CREATE TABLE login_failures (ip TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE machines (
    name TEXT PRIMARY KEY, key_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL,
    version TEXT, connected_at INTEGER, disconnected_at INTEGER, last_seen_at INTEGER,
    reach INTEGER NOT NULL DEFAULT 0, key_at INTEGER NOT NULL DEFAULT 0, next_key_hash TEXT,
    rotate_days INTEGER NOT NULL DEFAULT 30, manage INTEGER NOT NULL DEFAULT 0, owner TEXT NOT NULL DEFAULT ''
  );
CREATE TABLE members (
    workspace TEXT NOT NULL, machine TEXT NOT NULL, project TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '', read_only INTEGER NOT NULL DEFAULT 0, attach INTEGER NOT NULL DEFAULT 1,
    model TEXT NOT NULL DEFAULT '', effort TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (workspace, machine, project)
  );
CREATE TABLE messages (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL,
    from_machine TEXT NOT NULL, from_project TEXT NOT NULL,
    to_machine TEXT NOT NULL, to_project TEXT NOT NULL,
    reply_to TEXT, ok INTEGER NOT NULL, body TEXT NOT NULL, hop INTEGER NOT NULL, root TEXT NOT NULL,
    state TEXT NOT NULL, created_at INTEGER NOT NULL, done_at INTEGER, started_at INTEGER, session TEXT, cause TEXT,
    files TEXT NOT NULL, person TEXT NOT NULL DEFAULT ''
  );
CREATE TABLE people (email TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE projects (
    machine TEXT NOT NULL, name TEXT NOT NULL, agent TEXT NOT NULL, access TEXT NOT NULL, description TEXT NOT NULL,
    running INTEGER NOT NULL DEFAULT 0, queued INTEGER NOT NULL DEFAULT 0, since INTEGER, error TEXT,
    activity TEXT, options TEXT,
    PRIMARY KEY (machine, name)
  );
CREATE TABLE retired_machines (name TEXT PRIMARY KEY, owner TEXT NOT NULL);
CREATE TABLE session_models (
    session TEXT NOT NULL, machine TEXT NOT NULL, project TEXT NOT NULL, model TEXT NOT NULL, effort TEXT NOT NULL,
    PRIMARY KEY (session, machine, project)
  );
CREATE TABLE sessions (
    id TEXT PRIMARY KEY, workspace TEXT NOT NULL, title TEXT NOT NULL, talk INTEGER NOT NULL DEFAULT 0
  );
CREATE TABLE shared_versions (
    workspace TEXT NOT NULL, name TEXT NOT NULL, version INTEGER NOT NULL, file TEXT NOT NULL UNIQUE,
    by TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (workspace, name, version)
  );
CREATE TABLE workspace_people (
    workspace TEXT NOT NULL, email TEXT NOT NULL, PRIMARY KEY (workspace, email)
  );
CREATE TABLE workspaces (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, instructions TEXT NOT NULL DEFAULT ''
  );
CREATE INDEX artifacts_workspace ON artifacts (workspace);
CREATE INDEX connection_events_machine ON connection_events (machine);
CREATE INDEX messages_cause ON messages (cause) WHERE cause IS NOT NULL;
CREATE INDEX messages_done ON messages (done_at) WHERE done_at IS NOT NULL;
CREATE INDEX messages_open ON messages (to_machine, to_project) WHERE state != 'done';
CREATE INDEX messages_reply ON messages (reply_to) WHERE reply_to IS NOT NULL;
CREATE INDEX messages_root ON messages (root);
CREATE INDEX messages_session ON messages (session) WHERE session IS NOT NULL;
CREATE INDEX sessions_workspace ON sessions (workspace);
