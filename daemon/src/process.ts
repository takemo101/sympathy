// 外のコマンドの実行。

import { spawn } from 'node:child_process';

export interface Ran {
  readonly code: number | null;
  readonly out: string;
  /** 失敗の理由 */
  readonly err: string;
}

/** 端末につないで実行する（確認やログインに答えられる）。終了コードを返す */
export async function run(cwd: string, command: string, args: readonly string[]): Promise<number | null> {
  const child = spawn(command, [...args], { cwd, stdio: 'inherit' });
  const { promise, resolve: done } = Promise.withResolvers<number | null>();
  child.on('error', () => done(null));
  child.on('close', (code: number | null) => done(code));
  return promise;
}

/** `input` を渡して実行し、標準出力を受け取る。`timeoutMs`（0 は無制限）を過ぎたら殺して、code は null */
export async function capture(
  cwd: string,
  command: string,
  args: readonly string[],
  input = '',
  timeoutMs = 0,
): Promise<Ran> {
  const child = spawn(command, [...args], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  const stdin = child.stdin;
  const stdout = child.stdout;
  const stderr = child.stderr;
  let out = '';
  const { promise, resolve: done } = Promise.withResolvers<number | null>();
  child.on('error', () => done(null));
  child.on('close', (code: number | null) => done(code));
  // 読まずに終わる子に書いても、全体を止めない
  stdin.on('error', () => {});
  stdout.setEncoding('utf8');
  stdout.on('data', (chunk: string) => {
    out += chunk;
  });
  let err = '';
  stderr.setEncoding('utf8');
  stderr.on('data', (chunk: string) => {
    err += chunk;
  });
  stdin.end(input);
  const timer = timeoutMs > 0 ? setTimeout(() => child.kill('SIGKILL'), timeoutMs) : undefined;
  const code = await promise;
  clearTimeout(timer);
  return { code, out, err };
}
