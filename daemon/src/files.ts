// ~/.sympathy（`SYMPATHY_HOME`）の場所と、持ち主だけが読めるファイルの読み書き。

import { chmodSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/** package.json の version と同じ（バイナリは package.json を読めないので定数で持つ。version.test.ts が確かめる） */
export const VERSION = '0.2.1';

/** macOS の UNIX ソケットの場所の上限（終端を除くバイト数） */
const SOCKET_PATH_MAX = 103;

export const homeDir = (): string => resolve(process.env.SYMPATHY_HOME || join(homedir(), '.sympathy'));

/** 自分をもう一度起こすコマンド：バイナリならそれ自体、Node で動かしていれば node と main.ts */
export function selfCommand(): string[] {
  const script = process.argv[1] ?? '';
  return script.endsWith('.ts') ? [process.execPath, script] : [process.execPath];
}

/** 自動起動に書く環境変数。自動起動の PATH は短いので、いまのシェルのものを持っていく */
export function serviceVariables(home: string): { readonly name: string; readonly value: string }[] {
  const variables: { name: string; value: string }[] = [];
  const path = process.env.PATH;
  if (path !== undefined && path !== '') variables.push({ name: 'PATH', value: path });
  if (process.env.SYMPATHY_HOME) variables.push({ name: 'SYMPATHY_HOME', value: home });
  return variables;
}

/** 作って 0700 にし、実パスを返す（OS の制限の規則は実パスで書く） */
export function ensureHome(): string {
  const dir = homeDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  return realpathSync(dir);
}

export function socketPath(home: string): string {
  const path = join(home, 'daemon.sock');
  if (new TextEncoder().encode(path).length > SOCKET_PATH_MAX)
    throw new Error(`ソケットの場所が長すぎます（${path}）。SYMPATHY_HOME を短い場所にしてください`);
  return path;
}

export const errorCode = (e: unknown): string => (e instanceof Error ? ((e as NodeJS.ErrnoException).code ?? '') : '');

/** 無ければ null */
export function readOptional(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch (e) {
    if (errorCode(e) === 'ENOENT') return null;
    throw e;
  }
}

/** 0600 で、書きかけが見えないように置き換える */
export function writePrivate(file: string, text: string): void {
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, text, { mode: 0o600 });
  chmodSync(temporary, 0o600);
  renameSync(temporary, file);
}
