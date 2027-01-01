// 手元の sympathy のソースと wrangler を使うコマンド（`sympathy deploy`・`sympathy access`）の共通部品

import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { ensureHome, readOptional } from './files.ts';
import { listField, parseJson, textField } from './json.ts';
import { visible } from './lines.ts';
import { capture, run } from './process.ts';

export const CONFIG = 'hub/wrangler.jsonc';

/** 環境変数（`CLOUDFLARE_ENV`）に左右されず、設定の本体を配備する */
export const wrangler = (args: readonly string[]): string[] => ['exec', 'wrangler', ...args, '--env='];

export const failed = (step: string, why = ''): Error => {
  const detail = why.trim() === '' ? '' : `\n${visible(why.trim())}`;
  return new Error(`${step}に失敗しました。配備はここで止めます${detail}`);
};

export async function must(step: string, source: string, args: readonly string[]): Promise<void> {
  if ((await run(source, 'pnpm', args)) !== 0) throw failed(step);
}

/** sympathy のソースの置き場か */
function isSource(dir: string): boolean {
  const manifest = readOptional(join(dir, 'package.json'));
  return manifest !== null && textField(parseJson(manifest), 'name') === 'sympathy' && existsSync(join(dir, CONFIG));
}

/**
 * 指定、前に配備した場所、いまのフォルダとその上の順。前の場所を先にするのは、依頼で書けるプロジェクトに
 * 置かれた偽のソースを、そのフォルダで実行しただけで動かさないため
 */
export function findSource(given: string | undefined, last: string): string {
  const chosen = given === undefined ? last : resolve(given);
  if (chosen !== '') {
    if (!isSource(chosen)) throw new Error(`sympathy のソースではありません：${chosen}（--dir で指定してください）`);
    return realpathSync(chosen);
  }
  for (let dir = realpathSync(process.cwd()); ; dir = dirname(dir)) {
    if (isSource(dir)) return dir;
    if (dir === dirname(dir)) break;
  }
  throw new Error('sympathy のソースが見つかりません。そのフォルダで実行するか、--dir で指定してください');
}

export interface Account {
  readonly id: string;
  readonly name: string;
}

/** 配備先のアカウント。前の配備と違うときは止める（別のアカウントに、もう 1 つハブを作らない） */
export async function account(source: string, last: string): Promise<Account> {
  let who = await capture(source, 'pnpm', wrangler(['whoami', '--json']));
  if (who.code !== 0) {
    await must('Cloudflare へのログイン', source, wrangler(['login']));
    who = await capture(source, 'pnpm', wrangler(['whoami', '--json']));
    if (who.code !== 0) throw failed('Cloudflare へのログイン', who.err);
  }
  const accounts = listField(parseJson(who.out), 'accounts').map((a) => ({
    id: textField(a, 'id'),
    name: textField(a, 'name'),
  }));
  const named = accounts.map((a) => `${a.name}（${a.id}）`).join('、');
  const wanted = process.env.CLOUDFLARE_ACCOUNT_ID || last || (accounts.length === 1 ? (accounts[0]?.id ?? '') : '');
  if (wanted === '') throw new Error(`アカウントを CLOUDFLARE_ACCOUNT_ID で指定してください：${named}`);
  if (last !== '' && wanted !== last) {
    throw new Error(`前の配備と違うアカウントです（前回 ${last}、指定 ${wanted}）。配備しませんでした`);
  }
  const found = accounts.find((a) => a.id === wanted);
  if (found === undefined) throw new Error(`アカウント ${wanted} を使えません。使えるもの：${named}`);
  return found;
}

/** この Mac から前に配備・設定した内容（秘密は持たない） */
export function deployRecord(): { file: string; last: unknown } {
  const file = join(ensureHome(), 'deploy.json');
  const saved = readOptional(file);
  return { file, last: saved === null ? null : parseJson(saved) };
}
