// CLI の標準入出力：鍵の読み取りと、JSON の表示。

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { visible } from './lines.ts';

/** 端末の、打った文字を出すかどうか */
function echo(on: boolean): Promise<void> {
  const { promise, resolve: done } = Promise.withResolvers<void>();
  const child = spawn('stty', [on ? 'echo' : '-echo'], { stdio: 'inherit' });
  child.on('close', () => done());
  child.on('error', () => done());
  return promise;
}

/** 鍵の入力。打った文字を出さない（画面の履歴や、端末を読める道具に残さない） */
export async function readSecretLine(prompt: string): Promise<string> {
  if (process.stdin.isTTY !== true) return readLine(prompt);
  await echo(false);
  try {
    return await readLine(prompt);
  } finally {
    await echo(true);
    process.stderr.write('\n');
  }
}

/** 打ち込まれた 1 行か、流し込まれた全部 */
export function readLine(prompt: string): Promise<string> {
  if (process.stdin.isTTY !== true) return Promise.resolve(readFileSync(0, 'utf8').trim());
  process.stderr.write(prompt);
  const { promise, resolve: done } = Promise.withResolvers<string>();
  let text = '';
  const finish = (): void => {
    process.stdin.removeListener('data', read);
    process.stdin.removeListener('end', finish);
    process.stdin.pause();
    done(text.trim());
  };
  const read = (chunk: string): void => {
    text += chunk;
    if (text.includes('\n')) finish();
  };
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', read);
  process.stdin.on('end', finish);
  // 2 回目に読むときは、止めたものを再開する
  process.stdin.resume();
  return promise;
}

/** `-` なら、標準入力の全部 */
export const textOrStdin = (text: string): string => (text === '-' ? readFileSync(0, 'utf8') : text);

/** 取り返しのつかない操作の確認。端末で y と答えなければ `refused` を投げる */
export async function confirm(question: string, refused: string): Promise<void> {
  if (process.stdin.isTTY !== true) throw new Error('確認できません。端末で実行するか、--yes を付けてください');
  if ((await readLine(`${question} [y/N] `)).toLowerCase() !== 'y') throw new Error(refused);
}

/** 端末に出すときは、他の人が書いた制御文字で端末を操作させない */
export const forTerminal = (text: string): string => (process.stdout.isTTY === true ? visible(text) : text);

/** 他の人が書いた文字を含む。JSON が逃がさない制御文字もあるので、端末に出すときは落とす */
export function printJson(value: unknown): void {
  console.log(forTerminal(JSON.stringify(value, null, 2)));
}
