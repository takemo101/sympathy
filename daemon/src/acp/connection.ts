// ACP（Agent Client Protocol）の接続：エージェントを子プロセスとして起こし、標準入出力の JSON-RPC 2.0（1 行 1 つ）で話す。
// ACP を話さない相手（pi）は、訳し役（Dialect）を通す。
// 同じ作者の rikai（MIT）の app/src/server/acp/connection.ts を、sympathy 向けに小さくしたもの。
// シェルは使わない。相手が終わったら、待っている要求はすべて AcpClosed で終わる。子孫も一緒に止める（プロセスのまとまりごと）。

import { spawn } from 'node:child_process';
import { type Fields, isFields } from '../../../shared/json.ts';
import { messageOf, parseJson, textField } from '../json.ts';
import type { Dialect, Translated } from './dialect.ts';

/** 相手が「ログインが要る」と返すときの code（ACP） */
export const AUTH_REQUIRED = -32000;

/** 起こしてから会話を開くまでの、要求 1 つの待ち時間 */
export const START_MS = 60_000;

export interface AcpLaunch {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Record<string, string>;
  /** ACP を話さない相手の訳し役 */
  readonly dialect: Dialect | null;
}

export interface AcpHandlers {
  /** 相手からの要求。知らないもの（undefined）は、JSON-RPC の「使えない」で返す */
  readonly onRequest: (method: string, params: unknown) => unknown;
  readonly onNotify: (method: string, params: unknown) => void;
}

/** 接続が閉じた（起こせない・相手が終わった） */
export class AcpClosed extends Error {
  /** 相手の標準エラーの終わり（本文が混じりうるので、ログに出さない） */
  detail: string;
  constructor(message: string, detail: string) {
    super(message);
    this.detail = detail;
  }
}

/** 相手がエラーを返した */
export class AcpRemote extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

export interface AcpConnection {
  /** 要求を送って応答を待つ。timeoutMs が 0 なら、いつまでも待つ */
  request(method: string, params: unknown, timeoutMs: number): Promise<unknown>;
  notify(method: string, params: unknown): void;
  close(): void;
  readonly alive: boolean;
}

interface Waiting {
  readonly resolve: (v: unknown) => void;
  readonly reject: (e: Error) => void;
}

/** 常駐が終わるときに残さない（エージェントは自分では終わらないことがある） */
const live = new Set<number>();

function killGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // もう終わっている
  }
}

export function killAllAgents(): void {
  for (const pid of live) killGroup(pid, 'SIGKILL');
}

const KILL_AFTER_MS = 1500;
/** 終了のあと、残りの出力を読む時間 */
const DRAIN_MS = 1000;
const STDERR_KEEP = 2000;

export function connectAcp(launch: AcpLaunch, handlers: AcpHandlers): AcpConnection {
  const child = spawn(launch.command, [...launch.args], {
    cwd: launch.cwd,
    env: launch.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: true,
  });
  // child はレコードでないので、1 つずつ取り出して絞る（scriptc）
  const stdin = child.stdin;
  const stdout = child.stdout;
  const stderr = child.stderr;
  if (stdin === null || stdout === null || stderr === null) throw new Error('エージェントの標準入出力がありません');
  const pid = child.pid;
  const waiting = new Map<number, Waiting>();
  let nextId = 0;
  let closed: AcpClosed | null = null;
  let errorTail = '';
  let exited = false;

  const finish = (why: string): void => {
    if (closed !== null) return;
    closed = new AcpClosed(why, errorTail.trim());
    for (const w of waiting.values()) w.reject(closed);
    waiting.clear();
  };
  const write = (record: Fields): void => {
    if (closed === null && stdin.writable) stdin.write(`${JSON.stringify(record)}\n`);
  };
  const dialect = launch.dialect;
  const deliver = (t: Translated): void => {
    for (const record of t.toAgent) write(record);
    for (const record of t.toClient) receive(record);
  };
  const send = (message: Record<string, unknown>): void => {
    if (dialect === null) {
      message.jsonrpc = '2.0';
      write(message);
    } else deliver(dialect.outgoing(message));
  };
  const readLine = (line: string): void => {
    // JSON でない行（起動の知らせ・ログ）は読み飛ばす
    const m = parseJson(line);
    if (!isFields(m)) return;
    if (dialect === null) receive(m);
    else deliver(dialect.incoming(m));
  };
  const receive = (m: Fields): void => {
    const id = m.id;
    const method = textField(m, 'method');
    if (method !== '') {
      if (id === undefined) {
        handlers.onNotify(method, m.params);
        return;
      }
      const result = handlers.onRequest(method, m.params);
      if (result === undefined) send({ id, error: { code: -32601, message: `method not found: ${method}` } });
      else send({ id, result });
      return;
    }
    if (typeof id !== 'number') return;
    const wait = waiting.get(id);
    if (wait === undefined) return;
    waiting.delete(id);
    const error = m.error;
    if (isFields(error)) {
      const code = error.code;
      const more = textField(error.data, 'message') || textField(error.data, 'details');
      wait.reject(
        new AcpRemote(
          typeof code === 'number' ? code : 0,
          `${textField(error, 'message') || 'エラー'}${more === '' ? '' : `（${more}）`}`,
        ),
      );
    } else wait.resolve(m.result);
  };

  if (pid !== undefined) live.add(pid);
  child.on('error', (e) => finish(`起動できません（${messageOf(e)}）`));
  const ended = (code: number | null): void => finish(`終了しました（${code === null ? '止められた' : String(code)}）`);
  child.on('exit', (code) => {
    exited = true;
    // 残った子孫が出力を握っていると close が来ないので、まとまりごと止める
    if (pid !== undefined) {
      killGroup(pid, 'SIGKILL');
      live.delete(pid);
    }
    // 別の組に移った子孫は止まらず、close が来ないことがある
    setTimeout(() => {
      ended(code);
      stdin.destroy();
      stdout.destroy();
      stderr.destroy();
    }, DRAIN_MS);
  });
  child.on('close', ended);
  // 相手が先に終わったときの EPIPE は、close で分かる
  stdin.on('error', () => {});
  stderr.setEncoding('utf8');
  stderr.on('data', (chunk: string) => {
    errorTail = (errorTail + chunk).slice(-STDERR_KEEP);
  });
  // 行を分けるのは LF だけ（JSON の文字の中の U+2028・U+2029 で分けない）
  let rest = '';
  stdout.setEncoding('utf8');
  stdout.on('data', (chunk: string) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) readLine(line);
  });

  return {
    request(method, params, timeoutMs) {
      if (closed !== null) return Promise.reject(closed);
      nextId += 1;
      const id = nextId;
      const { promise, resolve, reject } = Promise.withResolvers<unknown>();
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              if (waiting.delete(id))
                reject(new AcpClosed(`${method} に ${Math.round(timeoutMs / 1000)} 秒応えません`, errorTail.trim()));
            }, timeoutMs)
          : undefined;
      waiting.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      send({ id, method, params });
      return promise;
    },
    notify(method, params) {
      send({ method, params });
    },
    get alive() {
      return closed === null;
    },
    close() {
      finish('閉じました');
      if (pid === undefined || exited) return;
      killGroup(pid, 'SIGTERM');
      setTimeout(() => {
        if (!exited) killGroup(pid, 'SIGKILL');
      }, KILL_AFTER_MS).unref();
    },
  };
}
