// テストと手元の確かめ用の、プロトコルを話す偽のハブ（`ws`）。届いたフレームは `frames` に残す。

import { createServer } from 'node:http';
import { type WebSocket, WebSocketServer } from 'ws';
import { parseClientFrame } from '../../shared/frames.ts';
import {
  type ClientFrame,
  type FileRef,
  type HistoryEntry,
  type Message,
  type Peer,
  SUBPROTOCOL,
  type WorkspaceRules,
} from '../../shared/protocol.ts';

export const KEY = 'test-key_0123';
export const MACHINE = 'mac1';

export interface Received {
  readonly frame: ClientFrame;
  /** 何本目の接続か（1 から） */
  readonly connection: number;
  readonly at: number;
}

export type FrameOf<T extends ClientFrame['type']> = Extract<ClientFrame, { type: T }>;

export interface FakeHub {
  readonly tokens: string[];
  readonly url: string;
  readonly frames: Received[];
  /** false なら done に done-ok を返さない */
  ackDone: boolean;
  /** send を断るときの code */
  refuseSend: string | null;
  peers: Peer[];
  /** 預かっているファイル（ID → 名前・中身） */
  readonly files: Map<string, { readonly project: string; readonly name: string; readonly bytes: Buffer }>;
  /** 取り寄せられるファイルを置いて、添える形を返す */
  addFile(name: string, bytes: Buffer): FileRef;
  /** 共有ファイル（名前 → 最新の版とファイルの ID） */
  readonly shared: Map<string, { version: number; fileId: string }>;
  /** 共有ファイルの要求の範囲（クエリか本文） */
  readonly sharedScopes: Record<string, unknown>[];
  /** `send` と `done` を、この機械の中で依頼と返信として回す */
  route: boolean;
  readonly connections: number;
  deliver(
    message: Partial<Message> & { to: string },
    history?: HistoryEntry[],
    also?: string[],
    talk?: string[] | null,
    rules?: WorkspaceRules | null,
  ): Message;
  waitFor<T extends ClientFrame['type']>(
    type: T,
    match?: (frame: FrameOf<T>, received: Received) => boolean,
    timeoutMs?: number,
  ): Promise<FrameOf<T>>;
  all<T extends ClientFrame['type']>(type: T): FrameOf<T>[];
  /** 配達済みの依頼を取り消す */
  cancel(id: string): void;
  /** 接続を切る（常駐は接続し直す） */
  drop(code?: number): void;
  close(): Promise<void>;
}

export async function startFakeHub(port = 0): Promise<FakeHub> {
  const files: FakeHub['files'] = new Map();
  const refOf = (id: string): FileRef => {
    const file = files.get(id);
    return { id, name: file?.name ?? '', size: file?.bytes.length ?? 0, type: 'application/octet-stream' };
  };
  const addFile = (project: string, name: string, bytes: Buffer): FileRef => {
    const id = `f${files.size + 1}`;
    files.set(id, { project, name, bytes });
    return refOf(id);
  };
  const shared: FakeHub['shared'] = new Map();
  const sharedScopes: FakeHub['sharedScopes'] = [];
  /** 接続とファイルの要求に付いていた、サービストークン（なければ空） */
  const tokens: string[] = [];
  const seen = (headers: Record<string, string | string[] | undefined>): void => {
    const id = headers['cf-access-client-id'];
    tokens.push(id === undefined ? '' : `${String(id)} ${String(headers['cf-access-client-secret'])}`);
  };
  const http = createServer((request, response) => {
    seen(request.headers);
    const url = new URL(request.url ?? '', 'http://hub');
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const answer = (status: number, value: unknown): void => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(value));
      };
      if (request.headers.authorization !== `Bearer ${KEY}`)
        answer(401, { error: 'bad_frame', message: 'キーが違います' });
      else if (request.method === 'POST' && url.pathname === '/v1/files') {
        const body = Buffer.concat(chunks);
        if (request.headers['content-length'] !== String(body.length))
          answer(411, { error: 'bad_frame', message: '長さがありません' });
        else answer(201, addFile(url.searchParams.get('project') ?? '', url.searchParams.get('name') ?? '', body));
      } else if (url.pathname === '/v1/shared' && request.method === 'POST') {
        const body = JSON.parse(String(Buffer.concat(chunks)));
        sharedScopes.push(body);
        const current = shared.get(body.name);
        if ((current?.version ?? null) !== body.base)
          answer(409, { error: 'conflict', message: 'ほかの版が保存されています' });
        else {
          const version = (current?.version ?? 0) + 1;
          shared.set(body.name, { version, fileId: body.file });
          answer(201, { version });
        }
      } else if (url.pathname === '/v1/shared') {
        sharedScopes.push(Object.fromEntries(url.searchParams));
        answer(200, {
          files: [...shared].map(([name, s]) => ({ name, version: s.version, size: refOf(s.fileId).size })),
        });
      } else if (url.pathname === '/v1/shared/file') {
        sharedScopes.push(Object.fromEntries(url.searchParams));
        const found = shared.get(url.searchParams.get('name') ?? '');
        if (found === undefined) answer(404, { error: 'unknown_file', message: 'ありません' });
        else
          answer(200, {
            name: url.searchParams.get('name'),
            version: found.version,
            file: { ...refOf(found.fileId), version: found.version },
          });
      } else {
        const file = files.get(url.pathname.replace('/v1/files/', ''));
        if (file === undefined) answer(404, { error: 'unknown_file', message: 'ありません' });
        else {
          response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': file.bytes.length });
          response.end(file.bytes);
        }
      }
    });
  });
  const server = new WebSocketServer({
    server: http,
    handleProtocols: () => SUBPROTOCOL,
    verifyClient: (info: { req: { headers: Record<string, string | string[] | undefined> } }) => {
      seen(info.req.headers);
      return String(info.req.headers['sec-websocket-protocol']).includes(`key.${KEY}`);
    },
  });
  const listening = Promise.withResolvers<void>();
  http.listen(port, '127.0.0.1', () => listening.resolve());
  await listening.promise;
  const address = http.address();
  if (address === null || typeof address === 'string') throw new Error('no port');

  const frames: Received[] = [];
  const watchers = new Set<() => void>();
  const sent = new Map<string, Message>();
  let socket: WebSocket | null = null;
  let connections = 0;
  let ids = 0;

  const push = (value: unknown): void => socket?.send(JSON.stringify(value));

  const hub: FakeHub = {
    url: `http://127.0.0.1:${address.port}`,
    tokens,
    frames,
    ackDone: true,
    refuseSend: null,
    peers: [],
    files,
    shared,
    sharedScopes,
    addFile: (name, bytes) => addFile('', name, bytes),
    route: false,
    get connections() {
      return connections;
    },
    deliver(partial, history = [], also = [], talk = null, rules = null) {
      ids += 1;
      const message: Message = {
        id: `m${ids}`,
        kind: 'request',
        from: 'other/dev',
        replyTo: null,
        ok: true,
        body: 'hello',
        hop: 0,
        createdAt: Date.now(),
        session: null,
        files: [],
        person: null,
        ...partial,
      };
      sent.set(message.id, message);
      push({ type: 'deliver', message, history, also, talk, rules });
      return message;
    },
    waitFor<T extends ClientFrame['type']>(
      type: T,
      match: (frame: FrameOf<T>, received: Received) => boolean = () => true,
      timeoutMs = 15_000,
    ): Promise<FrameOf<T>> {
      const find = (): FrameOf<T> | undefined =>
        frames.find((r) => r.frame.type === type && match(r.frame as FrameOf<T>, r))?.frame as FrameOf<T> | undefined;
      return new Promise((resolve, reject) => {
        const check = (): void => {
          const found = find();
          if (found === undefined) return;
          clearTimeout(timer);
          watchers.delete(check);
          resolve(found);
        };
        const timer = setTimeout(() => {
          watchers.delete(check);
          reject(new Error(`no ${type} frame; got ${JSON.stringify(frames.map((r) => r.frame))}`));
        }, timeoutMs);
        watchers.add(check);
        check();
      });
    },
    all<T extends ClientFrame['type']>(type: T): FrameOf<T>[] {
      return frames.filter((r) => r.frame.type === type).map((r) => r.frame as FrameOf<T>);
    },
    cancel(id) {
      push({ type: 'cancel', id });
    },
    drop(code) {
      if (code === undefined) socket?.terminate();
      else socket?.close(code);
    },
    async close() {
      for (const client of server.clients) client.terminate();
      await new Promise<void>((done) => server.close(() => done()));
      http.closeAllConnections();
      const closed = Promise.withResolvers<void>();
      http.close(() => closed.resolve());
      await closed.promise;
    },
  };

  server.on('connection', (ws) => {
    connections += 1;
    const connection = connections;
    socket = ws;
    ws.on('message', (data) => {
      const text = String(data);
      if (text === 'ping') {
        ws.send('pong');
        return;
      }
      const frame = parseClientFrame(text);
      if (frame === null) {
        ws.close(4002);
        throw new Error(`bad frame from daemon: ${text.slice(0, 200)}`);
      }
      frames.push({ frame, connection, at: Date.now() });
      if (frame.type === 'register') push({ type: 'welcome', machine: MACHINE, rotateDays: 30 });
      else if (frame.type === 'peers') push({ type: 'peers', ref: frame.ref, peers: hub.peers });
      else if (frame.type === 'send') {
        if (hub.refuseSend !== null)
          push({ type: 'error', ref: frame.ref, code: hub.refuseSend, message: '断りました' });
        else {
          const id = `s${++ids}`;
          push({ type: 'sent', ref: frame.ref, id });
          if (hub.route && frame.to.startsWith(`${MACHINE}/`))
            hub.deliver({
              id,
              from: `${MACHINE}/${frame.from}`,
              to: frame.to,
              body: frame.body,
              files: frame.files.map(refOf),
            });
        }
      } else if (frame.type === 'done' && hub.ackDone) {
        push({ type: 'done-ok', id: frame.id });
        const request = sent.get(frame.id);
        if (hub.route && request?.kind === 'request' && request.from.startsWith(`${MACHINE}/`))
          hub.deliver({
            id: `r${++ids}`,
            kind: 'reply',
            from: request.to,
            to: request.from,
            replyTo: request.id,
            ok: frame.ok,
            body: frame.body,
            files: frame.files.map(refOf),
          });
      }
      for (const watcher of [...watchers]) watcher();
    });
  });

  return hub;
}
