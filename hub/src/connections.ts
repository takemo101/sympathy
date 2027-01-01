// 外部 API の接続先（F22）。管理者が登録した相手だけを、アプリの代わりにハブが呼ぶ。
// キーはハブに置き、アプリにも画面にも返さない
import { isName, LIMITS } from '../../shared/protocol.ts';

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
const TIMEOUT_MS = 10_000;

export interface Connection {
  readonly name: string;
  /** この URL より下だけを呼ぶ */
  readonly base: string;
  readonly methods: string[];
  /** 認証などに足すヘッダーの名前。値は返さない */
  readonly header: string;
  readonly perMinute: number;
  readonly workspaces: string[];
}

export interface ConnectionInput {
  readonly name: string;
  readonly base: string;
  readonly methods: readonly string[];
  readonly header: string;
  /** 空なら、登録済みの値のまま */
  readonly secret: string;
  readonly perMinute: number;
  readonly workspaces: readonly string[];
}

export interface ApiResponse {
  readonly status: number;
  readonly type: string;
  readonly body: string;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS connections (
    name TEXT PRIMARY KEY, base TEXT NOT NULL, methods TEXT NOT NULL, header TEXT NOT NULL, secret TEXT NOT NULL,
    per_minute INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS connection_workspaces (
    connection TEXT NOT NULL, workspace TEXT NOT NULL, PRIMARY KEY (connection, workspace)
  );
`;

type Row = { name: string; base: string; methods: string; header: string; secret: string; per_minute: number };

const LOOPBACK: Readonly<Record<string, true>> = { '127.0.0.1': true, localhost: true, '[::1]': true };

/** 呼んでよい土台の URL（末尾は `/`）。https だけ。手元の試験のため、この機械は http も許す */
function baseOf(text: string): string | null {
  const url = URL.parse(text);
  if (url === null || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') return null;
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK[url.hostname] === true)) return null;
  return url.href.endsWith('/') ? url.href : `${url.href}/`;
}

/** 土台より下の URL。外へ出る指定は null */
function target(base: string, path: string): URL | null {
  const url = URL.parse(path.replace(/^\/+/, ''), base);
  if (url === null || !url.href.startsWith(base)) return null;
  // 相手が復号する `%2f`・`%5c` も断る。URL の解釈はタブや改行を落とすので、解釈した後の形を見る
  return /%(2f|5c)/i.test(url.pathname) && !/%(2f|5c)/i.test(new URL(base).pathname) ? null : url;
}

/** 応答から、送った秘密を伏せる（`Bearer x` の `x` だけ・JSON で逃がした形も）。形を変えて返す相手は防げない */
function redact(text: string, secret: string): string {
  if (secret === '') return text;
  const token = secret.slice(secret.indexOf(' ') + 1);
  const forms = [secret, token].flatMap((s) => [s, JSON.stringify(s).slice(1, -1)]);
  // 短すぎる部分は、本文を壊すだけ
  return forms.filter((s) => s.length >= 4).reduce((shown, s) => shown.replaceAll(s, '***'), text);
}

/** 大きすぎる応答は、途中で読むのをやめる */
async function limited(response: Response): Promise<string | null> {
  if (response.body === null) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > LIMITS.apiResponse) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return new TextDecoder().decode(bytes);
}

export class Connections {
  private readonly sql: SqlStorage;
  /** 分ごとの回数。休止で消えてよい */
  private readonly calls = new Map<string, { minute: number; count: number }>();

  constructor(sql: SqlStorage) {
    this.sql = sql;
    sql.exec(SCHEMA);
  }

  list(): Connection[] {
    return this.sql
      .exec<Row>('SELECT * FROM connections ORDER BY name')
      .toArray()
      .map((r) => this.toConnection(r));
  }

  /** そのワークスペースのアプリが使える接続先 */
  of(workspace: string): Connection[] {
    return this.list().filter((c) => c.workspaces.includes(workspace));
  }

  /** 作るか、置き換える。形が違えば、その理由 */
  save(input: ConnectionInput): string | null {
    const { name, header, secret, perMinute } = input;
    if (!isName(name)) return '名前は、英小文字か数字で始め、英小文字・数字・_・- の 32 文字までです';
    const base = baseOf(input.base);
    if (base === null) return 'URL は https で始めてください（? や # は付けられません）';
    const methods = METHODS.filter((m) => input.methods.includes(m));
    if (methods.length === 0) return '許可する操作を 1 つ以上選んでください';
    const old = this.row(name);
    // 登録済みの値を使い回して、送り先だけを別の相手に変えさせない
    if (secret === '' && old !== null && old.secret !== '' && new URL(old.base).origin !== new URL(base).origin) {
      return 'URL の相手を変えるときは、ヘッダーの値を入力し直してください';
    }
    const value = secret === '' ? (old?.secret ?? '') : secret;
    if (header !== '' && !/^[A-Za-z0-9-]{1,64}$/.test(header)) return 'ヘッダー名は、英数字と - にしてください';
    if ((header === '') !== (value === '')) return 'ヘッダー名と値は、両方入れるか、両方空にしてください';
    // 改行で別のヘッダーを作らせない
    if (value.length > 4096 || /[^\x20-\x7e]/.test(value)) return 'ヘッダーの値に使えない文字があります';
    if (!Number.isInteger(perMinute) || perMinute < 1 || perMinute > 600) return '回数の上限は 1〜600 です';
    this.sql.exec(
      'INSERT OR REPLACE INTO connections (name, base, methods, header, secret, per_minute) VALUES (?, ?, ?, ?, ?, ?)',
      name,
      base,
      methods.join(' '),
      header,
      header === '' ? '' : value,
      perMinute,
    );
    this.sql.exec('DELETE FROM connection_workspaces WHERE connection = ?', name);
    for (const workspace of input.workspaces) {
      this.sql.exec(
        'INSERT OR IGNORE INTO connection_workspaces (connection, workspace) VALUES (?, ?)',
        name,
        workspace,
      );
    }
    return null;
  }

  remove(name: string): void {
    this.sql.exec('DELETE FROM connection_workspaces WHERE connection = ?', name);
    this.sql.exec('DELETE FROM connections WHERE name = ?', name);
  }

  removeWorkspace(workspace: string): void {
    this.sql.exec('DELETE FROM connection_workspaces WHERE workspace = ?', workspace);
  }

  /** そのワークスペースのアプリからの呼び出し */
  async call(workspace: string, request: unknown): Promise<ApiResponse | { error: string }> {
    const fields = typeof request === 'object' && request !== null ? (request as Record<string, unknown>) : {};
    const { connection, path = '', method = 'GET', body } = fields;
    const row = typeof connection === 'string' ? this.row(connection) : null;
    // ほかのワークスペースの接続先は、ないものと同じ
    const found = row === null ? null : this.toConnection(row);
    if (row === null || found === null || !found.workspaces.includes(workspace)) {
      return { error: 'このワークスペースで使える接続先に、その名前はありません' };
    }
    if (typeof method !== 'string' || !found.methods.includes(method)) {
      return { error: `この接続先で許可されている操作は ${found.methods.join('・')} です` };
    }
    const url = typeof path === 'string' ? target(found.base, path) : null;
    if (url === null) return { error: 'path は、接続先の URL より下にしてください' };
    if (body !== undefined && (typeof body !== 'string' || body.length > LIMITS.apiRequest || method === 'GET')) {
      return { error: `本文は ${LIMITS.apiRequest / 1000}KB までの文字列で、GET には付けられません` };
    }
    const minute = Math.floor(Date.now() / 60_000);
    const used = this.calls.get(found.name);
    const count = used?.minute === minute ? used.count : 0;
    if (count >= found.perMinute) return { error: '呼び出しが多すぎます。1 分ほど待ってください' };
    this.calls.set(found.name, { minute, count: count + 1 });

    const headers = new Headers({ Accept: 'application/json, text/*;q=0.9' });
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    if (row.header !== '') headers.set(row.header, row.secret);
    try {
      // 移動先へは付いていかない：キーを別の相手に送らない
      const response = await fetch(url, {
        method,
        headers,
        body: body ?? null,
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const text = await limited(response);
      if (text === null) return { error: `応答が大きすぎます（${LIMITS.apiResponse / 1_000_000}MB まで）` };
      return {
        status: response.status,
        type: response.headers.get('Content-Type') ?? '',
        body: redact(text, row.secret),
      };
    } catch {
      return { error: '接続先を呼べませんでした' };
    }
  }

  private row(name: string): Row | null {
    return this.sql.exec<Row>('SELECT * FROM connections WHERE name = ?', name).toArray()[0] ?? null;
  }

  private toConnection(r: Row): Connection {
    const workspaces = this.sql
      .exec<{ workspace: string }>('SELECT workspace FROM connection_workspaces WHERE connection = ?', r.name)
      .toArray()
      .map((w) => w.workspace);
    return {
      name: r.name,
      base: r.base,
      methods: r.methods.split(' '),
      header: r.header,
      perMinute: r.per_minute,
      workspaces,
    };
  }
}
