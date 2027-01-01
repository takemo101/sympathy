// CLI の標準入出力：鍵の読み取りと、JSON の表示。

import { readFileSync } from 'node:fs';
import { visible } from './lines.ts';

/** 打ち込まれた 1 行か、流し込まれた全部 */
export function readSecretLine(prompt: string): Promise<string> {
  if (process.stdin.isTTY !== true) return Promise.resolve(readFileSync(0, 'utf8').trim());
  process.stderr.write(prompt);
  const { promise, resolve: done } = Promise.withResolvers<string>();
  let text = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    text += chunk;
    if (!text.includes('\n')) return;
    process.stdin.pause();
    done(text.trim());
  });
  process.stdin.on('end', () => done(text.trim()));
  return promise;
}

/** 他の人が書いた文字を含む。JSON が逃がさない制御文字もあるので、端末に出すときは落とす */
export function printJson(value: unknown): void {
  const text = JSON.stringify(value, null, 2);
  console.log(process.stdout.isTTY === true ? visible(text) : text);
}
