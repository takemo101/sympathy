// 手元の workerd でハブを起こし、本物の HTTP と WebSocket で話す
import { createTestHarness, type TestHarness } from 'wrangler';
import { WebSocket } from 'ws';
import { parseServerFrame } from '../../shared/frames.ts';
import {
  type ClientFrame,
  KEY_PREFIX,
  type Message,
  type ProjectInfo,
  type ServerFrame,
  SUBPROTOCOL,
} from '../../shared/protocol.ts';

export const ADMIN_TOKEN = 'test-admin-token-0123456789-abcdefghij';

type Frame<T extends ServerFrame['type']> = Extract<ServerFrame, { type: T }>;
/** 同じ名前を繰り返すフォーム（チェックボックス）は、組の配列で渡す */
type Form = Record<string, string> | [string, string][];

export class TestHub {
  readonly server: TestHarness;
  readonly origin: string;
  private readonly adminToken: string;
  private readonly clients: Client[] = [];
  private cookie: string | null = null;
  private machines = 0;

  private constructor(server: TestHarness, origin: string, adminToken: string) {
    this.server = server;
    this.origin = origin;
    this.adminToken = adminToken;
  }

  static async start(adminToken: string = ADMIN_TOKEN, vars: Record<string, string> = {}): Promise<TestHub> {
    const server = createTestHarness({
      workers: [
        {
          configPath: `${import.meta.dirname}/../wrangler.jsonc`,
          secrets: { ADMIN_TOKEN: adminToken, ...vars },
        },
      ],
    });
    const { url } = await server.listen();
    return new TestHub(server, url.origin, adminToken);
  }

  /** ログインせずに送る要求。POST には同じ Origin を付ける */
  request(path: string, init: { form?: Form; headers?: Record<string, string> } = {}) {
    return fetch(`${this.origin}${path}`, {
      redirect: 'manual',
      ...(init.form === undefined
        ? { headers: init.headers }
        : {
            method: 'POST',
            headers: { Origin: this.origin, ...init.headers },
            body: new URLSearchParams(init.form),
          }),
    });
  }

  async login(): Promise<string> {
    const res = await this.request('/admin/login', { form: { token: this.adminToken } });
    const value = res.headers.getSetCookie()[0]?.split(';')[0];
    if (res.status !== 303 || value === undefined) throw new Error(`login failed: ${res.status}`);
    return value;
  }

  /** ログイン済みの要求 */
  async admin(path: string, form?: Form) {
    this.cookie ??= await this.login();
    return this.request(path, { form, headers: { Cookie: this.cookie } });
  }

  /** `reach` は、セッションの外で他の端末へ依頼できる許可（配達の規則のテストは、許可した端末で行う） */
  async addMachine(reach = true): Promise<{ name: string; key: string }> {
    this.machines += 1;
    const name = `mac${this.machines}`;
    const res = await this.admin('/admin/machines', { name });
    const key = /<pre class="secret"[^>]*>([^<]+)<\/pre>/.exec(await res.text())?.[1];
    if (res.status !== 200 || key === undefined) throw new Error(`add machine failed: ${res.status}`);
    if (reach) await this.admin(`/admin/machines/${name}/reach`, { reach: 'on' });
    return { name, key };
  }

  connect(protocols: string[], headers: Record<string, string> = {}): Client {
    const client = new Client(`${this.origin.replace('http', 'ws')}/v1/connect`, protocols, headers);
    this.clients.push(client);
    return client;
  }

  async open(key: string): Promise<Client> {
    const client = this.connect([SUBPROTOCOL, `${KEY_PREFIX}${key}`]);
    await client.opened;
    return client;
  }

  /** 機械を追加して接続し、プロジェクトを登録した状態にする */
  async machine(...projects: string[]) {
    const added = await this.addMachine();
    const client = await this.open(added.key);
    await client.register(projects);
    return { ...added, client };
  }

  async close(): Promise<void> {
    for (const client of this.clients) client.socket.terminate();
    await this.server.close();
  }
}

export class Client {
  readonly socket: WebSocket;
  readonly opened: Promise<void>;
  readonly closed: Promise<number>;
  private readonly queue: ServerFrame[] = [];
  private wake: () => void = () => {};
  private refs = 0;

  constructor(url: string, protocols: string[], headers: Record<string, string> = {}) {
    this.socket = new WebSocket(url, protocols, { headers });
    const opened = Promise.withResolvers<void>();
    this.socket.once('open', () => opened.resolve());
    this.socket.on('error', opened.reject);
    this.opened = opened.promise;
    const closed = Promise.withResolvers<number>();
    this.socket.once('close', closed.resolve);
    this.closed = closed.promise;
    this.socket.on('message', (data) => {
      const text = String(data);
      if (text === 'pong') return;
      const frame = parseServerFrame(text);
      if (frame === null) throw new Error(`unparsable server frame: ${text}`);
      this.queue.push(frame);
      this.wake();
    });
  }

  send(frame: ClientFrame): void {
    this.socket.send(JSON.stringify(frame));
  }

  async next(): Promise<ServerFrame> {
    for (;;) {
      const frame = this.queue.shift();
      if (frame !== undefined) return frame;
      const arrived = Promise.withResolvers<void>();
      const timer = setTimeout(() => arrived.reject(new Error('no frame from hub')), 5_000);
      this.wake = arrived.resolve;
      await arrived.promise;
      clearTimeout(timer);
    }
  }

  async expect<T extends ServerFrame['type']>(type: T): Promise<Frame<T>> {
    const frame = await this.next();
    if (frame.type !== type) throw new Error(`expected ${type}, got ${JSON.stringify(frame)}`);
    return frame as Frame<T>;
  }

  /** 往復 1 回。次に `peers` が届けば、その前に配られたフレームはない */
  async peers() {
    this.refs += 1;
    const ref = `p${this.refs}`;
    this.send({ type: 'peers', ref });
    return (await this.expect('peers')).peers;
  }

  async register(projects: (string | ProjectInfo)[], active: string[] = []): Promise<void> {
    this.send({
      type: 'register',
      version: '0.1.0',
      projects: projects.map((p) =>
        typeof p === 'string' ? { name: p, agent: 'claude', access: 'read', description: '' } : p,
      ),
      active,
    });
    await this.expect('welcome');
  }

  private sendRequest(from: string, to: string, body: string, cause: string | null, files: string[]): void {
    this.refs += 1;
    this.send({ type: 'send', ref: `s${this.refs}`, from, to, body, cause, files, session: null });
  }

  /** 受け付けられる送信。依頼の id を返す */
  async request(
    from: string,
    to: string,
    body = 'hello',
    cause: string | null = null,
    files: string[] = [],
  ): Promise<string> {
    this.sendRequest(from, to, body, cause, files);
    return (await this.expect('sent')).id;
  }

  /** 断られる送信。理由の code を返す */
  async rejected(
    from: string,
    to: string,
    body = 'hello',
    cause: string | null = null,
    files: string[] = [],
  ): Promise<string> {
    this.sendRequest(from, to, body, cause, files);
    return (await this.expect('error')).code;
  }

  async delivered(): Promise<Message> {
    return (await this.expect('deliver')).message;
  }

  async done(id: string, ok = true, body = '', files: string[] = []): Promise<void> {
    this.send({ type: 'done', id, ok, body, files });
    const frame = await this.expect('done-ok');
    if (frame.id !== id) throw new Error(`done-ok for ${frame.id}, expected ${id}`);
  }

  async disconnect(): Promise<void> {
    this.socket.close();
    await this.closed;
  }
}
