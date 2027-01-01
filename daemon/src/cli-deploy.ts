// `sympathy deploy`：ハブを Cloudflare に配備する。初回も更新も同じコマンドで、このリポジトリのソースと
// wrangler を使う。管理トークンは、無いときだけ作る（更新で上書きしない）

import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { only, parseArgs } from './cli-args.ts';
import { account, CONFIG, capture, deployRecord, failed, findSource, must, wrangler } from './cli-cloudflare.ts';
import { readLine } from './cli-io.ts';
import { ensureHome, readOptional, writePrivate } from './files.ts';
import { field, listField, parseJson, textField } from './json.ts';
import { visible } from './lines.ts';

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
      const targets = listField(entry, 'targets').filter((t): t is string => typeof t === 'string');
      return targets.find((t) => t.startsWith('https://')) ?? '';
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
  const { file: record, last } = deployRecord();
  const source = findSource(options.values.get('--dir'), textField(last, 'source'));
  const { commit, dirty } = await revision(source);

  console.log(`ソース：${source}（コミット ${commit}${dirty ? '、コミットしていない変更あり' : ''}）`);
  console.log(`この Mac からの前回の配備：${textField(last, 'commit') || 'なし'}`);
  if (!options.values.has('--yes')) {
    if (process.stdin.isTTY !== true) throw new Error('確認できません。端末で実行するか、--yes を付けてください');
    const answer = await readLine('Cloudflare に配備します。よろしいですか [y/N] ');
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
  writePrivate(record, JSON.stringify({ source, commit, account: target.id, url }));

  console.log(`
配備しました。${url}
- 初めてなら：URL の /admin にログインして端末を追加し、各 Mac で sympathy login <URL>
- 更新なら：各 Mac で just install して、常駐を起こし直す（ハブを先に更新する。端末が先だと、新しい指定が古いハブに無視される）`);
}
