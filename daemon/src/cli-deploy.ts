// `sympathy deploy`：ハブを Cloudflare に配備する。初回も更新も同じコマンドで、このリポジトリのソースと
// wrangler を使う。管理トークンは、無いときだけ作る（更新で上書きしない）

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { only, parseArgs } from './cli-args.ts';
import { readSecretLine } from './cli-io.ts';
import { ensureHome, readOptional, writePrivate } from './files.ts';
import { field, listField, parseJson, textField } from './json.ts';
import { visible } from './lines.ts';

const CONFIG = 'hub/wrangler.jsonc';

interface Ran {
  readonly code: number | null;
  readonly out: string;
  /** 失敗の理由 */
  readonly err: string;
}

/** 端末につないで実行する（wrangler の確認やログインに答えられる）。終了コードを返す */
async function run(cwd: string, command: string, args: readonly string[]): Promise<number | null> {
  const child = spawn(command, [...args], { cwd, stdio: 'inherit' });
  const { promise, resolve: done } = Promise.withResolvers<number | null>();
  child.on('error', () => done(null));
  child.on('close', (code: number | null) => done(code));
  return promise;
}

/** `input` を渡して実行し、標準出力を受け取る */
async function capture(cwd: string, command: string, args: readonly string[], input = ''): Promise<Ran> {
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
  return { code: await promise, out, err };
}

/** 環境変数（`CLOUDFLARE_ENV`）に左右されず、設定の本体を配備する */
const wrangler = (args: readonly string[]): string[] => ['exec', 'wrangler', ...args, '--env='];

const failed = (step: string, why = ''): Error => {
  const detail = why.trim() === '' ? '' : `\n${visible(why.trim())}`;
  return new Error(`${step}に失敗しました。配備はここで止めます${detail}`);
};

async function must(step: string, source: string, args: readonly string[]): Promise<void> {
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
function findSource(given: string | undefined, last: string): string {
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

/** 何を配備するのかを、利用者が確かめられるように */
async function revision(source: string): Promise<{ commit: string; dirty: boolean }> {
  const head = await capture(source, 'git', ['rev-parse', '--short', 'HEAD']);
  const changed = await capture(source, 'git', ['status', '--porcelain']);
  return { commit: head.code === 0 ? head.out.trim() : '不明', dirty: changed.out.trim() !== '' };
}

async function ensureBucket(source: string): Promise<void> {
  // 置き場の名前は、wrangler の設定が持つ
  const name = /"bucket_name":\s*"([^"]+)"/.exec(readOptional(join(source, CONFIG)) ?? '')?.[1];
  if (name === undefined) throw new Error(`${CONFIG} に R2 の bucket_name がありません`);
  if ((await capture(source, 'pnpm', wrangler(['r2', 'bucket', 'info', name]))).code === 0) return;
  const step = 'R2 の置き場の作成（Cloudflare の画面で R2 を有効にしてください）';
  await must(step, source, wrangler(['r2', 'bucket', 'create', name]));
}

interface Account {
  readonly id: string;
  readonly name: string;
}

/** 配備先のアカウント。前の配備と違うときは止める（別のアカウントに、もう 1 つハブを作らない） */
async function account(source: string, last: string): Promise<Account> {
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

/** 配備して、URL を返す。wrangler は、確認で断られても正常に終わるので、版ができたかを記録で確かめる */
async function upload(source: string, commit: string): Promise<string> {
  const output = join(ensureHome(), 'deploy-output.ndjson');
  rmSync(output, { force: true });
  process.env.WRANGLER_OUTPUT_FILE_PATH = output;
  await must('ハブの配備', source, wrangler(['deploy', '-c', CONFIG, '--message', `sympathy ${commit}`]));
  const records = (readOptional(output) ?? '').split('\n').filter((line) => line !== '');
  rmSync(output, { force: true });
  for (const line of records) {
    const entry = parseJson(line);
    if (textField(entry, 'type') === 'deploy' && textField(entry, 'version_id') !== '') {
      return listField(entry, 'targets')
        .filter((t) => typeof t === 'string')
        .join('、');
    }
  }
  throw new Error('配備されていません（wrangler の確認で中止した可能性があります）。git status も確かめてください');
}

/** 管理トークンが無ければ作る。あるかを確かめられないときは、上書きしないように止める */
async function ensureToken(source: string): Promise<void> {
  const listed = await capture(source, 'pnpm', wrangler(['secret', 'list', '-c', CONFIG, '--format', 'json']));
  if (listed.code !== 0) throw failed('秘密の一覧の取得', listed.err);
  const parsed = parseJson(listed.out);
  if (!Array.isArray(parsed)) throw new Error('秘密の一覧が読めません。管理トークンは変えていません');
  if (listField({ secrets: parsed }, 'secrets').some((s) => field(s, 'name') === 'ADMIN_TOKEN')) {
    console.log('管理トークンは、設定済みのものをそのまま使います');
    return;
  }
  const token = randomBytes(24).toString('hex');
  const put = wrangler(['secret', 'put', 'ADMIN_TOKEN', '-c', CONFIG]);
  const done = await capture(source, 'pnpm', put, `${token}\n`);
  if (done.code !== 0) {
    const retry = `pnpm exec wrangler secret put ADMIN_TOKEN -c ${CONFIG}`;
    throw failed(`管理トークンの設定（画面に入れないときは ${retry} で設定し直してください）`, done.err);
  }
  if (process.stdout.isTTY === true) {
    console.log(`管理トークン（今だけ表示します。控えてください）：\n${token}`);
    return;
  }
  // 端末でない出力は記録に残りうるので、持ち主だけが読めるファイルに置く
  const saved = join(ensureHome(), 'admin-token');
  writePrivate(saved, `${token}\n`);
  console.log(`管理トークンを ${saved} に保存しました。控えたら削除してください`);
}

export async function deploy(args: readonly string[]): Promise<void> {
  const options = parseArgs(args, ['--dir'], ['--yes']);
  only(options, 0);
  const record = join(ensureHome(), 'deploy.json');
  const saved = readOptional(record);
  const last = saved === null ? null : parseJson(saved);
  const source = findSource(options.values.get('--dir'), textField(last, 'source'));
  const { commit, dirty } = await revision(source);

  console.log(`ソース：${source}（コミット ${commit}${dirty ? '、コミットしていない変更あり' : ''}）`);
  console.log(`この Mac からの前回の配備：${textField(last, 'commit') || 'なし'}`);
  if (!options.values.has('--yes')) {
    if (process.stdin.isTTY !== true) throw new Error('確認できません。端末で実行するか、--yes を付けてください');
    const answer = await readSecretLine('Cloudflare に配備します。よろしいですか [y/N] ');
    if (answer.toLowerCase() !== 'y') throw new Error('配備しませんでした');
  }

  await must('依存の取得（pnpm install）', source, ['install', '--frozen-lockfile']);
  const check = '保存データの表の確認（配備済みのハブを壊す変更があります）';
  await must(check, source, ['exec', 'vitest', 'run', 'hub/test/schema.test.ts']);
  const target = await account(source, textField(last, 'account'));
  console.log(`配備先のアカウント：${visible(target.name)}（${target.id}）`);
  process.env.CLOUDFLARE_ACCOUNT_ID = target.id;
  await ensureBucket(source);
  const url = await upload(source, commit);
  await ensureToken(source);
  writePrivate(record, JSON.stringify({ source, commit, account: target.id }));

  console.log(`
配備しました。${url}
- 初めてなら：URL の /admin にログインして端末を追加し、各 Mac で sympathy login <URL>
- 更新なら：各 Mac で just install して、常駐を起こし直す（ハブを先に更新する。端末が先だと、新しい指定が古いハブに無視される）`);
}
