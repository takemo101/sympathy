// 受信箱（F26）と、いまのフォルダの添付。CLI と手元の MCP が同じ操作をする。
// 本文は他の人が書いたデータ。どれを片付けるかは、利用者が決める。

import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { only, parseArgs, takeAll } from './cli-args.ts';
import { daemonCall, hubRequest } from './cli-client.ts';
import { loadConfig } from './config.ts';
import { ensureHome } from './files.ts';
import { downloadFile } from './hub.ts';
import { field, listField, messageOf, textField } from './json.ts';
import { visible } from './lines.ts';

/** 受信箱は対話中のエージェントが読む。利用者に見えない文字は、出力先が端末でなくても落とす */
function printForAgent(value: unknown): void {
  console.log(visible(JSON.stringify(value, null, 2)));
}

/** いまのフォルダが含まれる登録プロジェクト（入れ子なら深い方） */
export function projectHere(): string {
  const here = realpathSync(process.cwd());
  let found = '';
  let depth = -1;
  for (const p of loadConfig(ensureHome()).projects) {
    if ((here === p.path || here.startsWith(`${p.path}/`)) && p.path.length > depth) {
      found = p.name;
      depth = p.path.length;
    }
  }
  if (found === '') throw new Error('このフォルダは登録されていません。--project 名前 か --all を指定してください');
  return found;
}

/** 添付の指定。いまのフォルダから書けるように、常駐へは絶対パスで渡す */
export function attachmentsOf(paths: readonly string[]): { files: string[]; project: string } {
  if (paths.length === 0) return { files: [], project: '' };
  return { files: paths.map((path) => resolve(path)), project: projectHere() };
}

/** 添付を ~/.sympathy/inbox/<ID>/ に保存して、場所を返す。名前は送り主が決めた文字なので、フォルダから出さない */
export async function saveAttachments(id: string, files: readonly unknown[]): Promise<string[]> {
  if (files.length === 0) return [];
  const config = loadConfig(ensureHome());
  if (config.hub === null || config.key === null) throw new Error('先に sympathy login してください');
  const dir = join(ensureHome(), 'inbox', basename(id));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const saved: string[] = [];
  for (const [i, file] of files.entries()) {
    const safe = basename(textField(file, 'name')).replace(/[\p{Cc}\p{Cf}]/gu, '');
    const path = join(dir, `${String(i + 1)}-${safe || 'file'}`);
    try {
      writeFileSync(path, await downloadFile(config.hub, config.key, config.access, textField(file, 'id')));
      saved.push(path);
    } catch (e) {
      saved.push(`${safe}：取得できません（${messageOf(e)}）`);
    }
  }
  return saved;
}

export async function finishInbox(id: string, ok: boolean, body: string, paths: readonly string[]): Promise<void> {
  const request = attachmentsOf(paths);
  const files = request.files.length === 0 ? [] : listField(await daemonCall()('POST', '/upload', request), 'files');
  await hubRequest('POST', `/v1/inbox/${encodeURIComponent(id)}/done`, { ok, body, files });
}

export async function inbox(args: readonly string[]): Promise<void> {
  const [action] = args;
  if (action === 'take') {
    const [id = ''] = only(parseArgs(args.slice(1), [], []), 1);
    const taken = field(await hubRequest('POST', `/v1/inbox/${encodeURIComponent(id)}/take`, {}), 'item');
    const saved = await saveAttachments(id, listField(taken, 'files'));
    printForAgent({ item: taken, savedFiles: saved });
    return;
  }
  if (action === 'done') {
    const attached = takeAll(args.slice(1), '--file');
    const options = parseArgs(attached.rest, [], ['--fail']);
    const [id = '', text = ''] = only(options, 2);
    const body = text === '-' ? readFileSync(0, 'utf8') : text;
    const ok = !options.values.has('--fail');
    await finishInbox(id, ok, body, attached.values);
    console.log('完了にして、結果を返しました');
    return;
  }
  const options = parseArgs(args, ['--project'], ['--all']);
  only(options, 0);
  const project = options.values.has('--all') ? null : (options.values.get('--project') ?? projectHere());
  const query = project === null ? '' : `?project=${encodeURIComponent(project)}`;
  printForAgent(listField(await hubRequest('GET', `/v1/inbox${query}`, null), 'items'));
}
