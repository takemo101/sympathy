// CLI・`sympathy mcp` と常駐の間の、UNIX ソケットの HTTP。

import { chmodSync, existsSync, unlinkSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { type Fields, isFields } from '../../shared/json.ts';
import { LIMITS } from '../../shared/protocol.ts';
import { FILE_MS } from './hub-http.ts';
import { messageOf, parseJson, textField } from './json.ts';

const CALL_MS = 60_000;

/** 16KB の本文が JSON で膨らんでも入る大きさ */
const BODY_MAX = 256 * 1024;

export class IpcError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** 常駐に届かない（起きていない） */
export class IpcUnavailable extends Error {}

export interface IpcRequest {
  readonly method: string;
  readonly path: string;
  readonly token: string;
  readonly body: Fields;
}

export interface IpcResponse {
  readonly status: number;
  readonly body: unknown;
}

export interface IpcServer {
  close(): void;
}

export function ipcRequest(socket: string, call: IpcRequest, timeoutMs: number): Promise<IpcResponse> {
  const { promise, resolve, reject } = Promise.withResolvers<IpcResponse>();
  const outgoing = request(
    {
      socketPath: socket,
      path: call.path,
      method: call.method,
      headers: {
        authorization: `Bearer ${call.token}`,
        'content-type': 'application/json',
        connection: 'close',
      },
    },
    (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => {
        text += chunk;
      });
      response.on('end', () => {
        clearTimeout(timer);
        resolve({ status: response.statusCode ?? 0, body: parseJson(text) });
      });
    },
  );
  const timer = setTimeout(() => {
    outgoing.destroy();
    reject(new Error('常駐が応えません'));
  }, timeoutMs);
  outgoing.on('error', (e) => {
    clearTimeout(timer);
    reject(new IpcUnavailable(messageOf(e)));
  });
  // GET に本文を付けると、長さの指定がなくて次の要求とみなされる
  if (call.method === 'GET') outgoing.end();
  else {
    // 型の上の undefined を除く（scriptc は string | undefined を書けない）
    const payload: string = `${JSON.stringify(call.body)}`;
    outgoing.end(payload);
  }
  return promise;
}

/**
 * 常駐に頼み、断られたら理由を投げる。`files` は運ぶファイルの数で、そのぶん長く待つ
 * （早く諦めると、送れたのに失敗に見えて、送り直される）
 */
export async function ipcCall(socket: string, call: IpcRequest, files: number): Promise<unknown> {
  const response = await ipcRequest(socket, call, CALL_MS + Math.min(files, LIMITS.files) * FILE_MS);
  if (response.status !== 200) throw new Error(textField(response.body, 'error') || '常駐が断りました');
  return response.body;
}

/** 常駐が起きているか（合言葉を持たずに確かめる：401 でも応えがあれば起きている） */
export async function ipcAlive(socket: string): Promise<boolean> {
  if (!existsSync(socket)) return false;
  try {
    await ipcRequest(socket, { method: 'GET', path: '/', token: '', body: {} }, 5000);
    return true;
  } catch (e) {
    if (e instanceof IpcUnavailable) return false;
    // 応えが遅いだけなら、起きているとみなす
    return true;
  }
}

export async function serveIpc(socket: string, handle: (call: IpcRequest) => Promise<unknown>): Promise<IpcServer> {
  if (await ipcAlive(socket)) throw new Error('常駐プログラムは既に動いています');
  // 前の常駐が残したソケット
  if (existsSync(socket)) unlinkSync(socket);
  const server = createServer((incoming, response) => {
    const answer = (status: number, body: unknown): void => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    let text = '';
    let tooLarge = false;
    incoming.setEncoding('utf8');
    incoming.on('data', (chunk: string) => {
      if (tooLarge) return;
      text += chunk;
      if (text.length > BODY_MAX) {
        tooLarge = true;
        text = '';
      }
    });
    incoming.on('end', () => {
      if (tooLarge) {
        answer(413, { error: '要求が大きすぎます' });
        return;
      }
      const body = text === '' ? {} : parseJson(text);
      if (!isFields(body)) {
        answer(400, { error: '要求の形が違います' });
        return;
      }
      const header = incoming.headers.authorization;
      const authorization = typeof header === 'string' ? header : '';
      const call: IpcRequest = {
        method: incoming.method ?? '',
        path: incoming.url ?? '',
        token: authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : '',
        body,
      };
      handle(call).then(
        (result) => answer(200, result),
        (e: unknown) => {
          if (e instanceof IpcError) {
            answer(e.status, { error: e.message });
            return;
          }
          console.error(`内部エラー：${messageOf(e)}`);
          answer(500, { error: `内部エラー：${messageOf(e)}` });
        },
      );
    });
  });
  const listening = Promise.withResolvers<void>();
  server.on('error', (e) => listening.reject(e));
  server.listen(socket, () => listening.resolve());
  await listening.promise;
  chmodSync(socket, 0o600);
  return {
    close() {
      server.close();
      if (existsSync(socket)) unlinkSync(socket);
    },
  };
}
