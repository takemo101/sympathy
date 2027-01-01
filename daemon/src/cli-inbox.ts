// 受信箱（F26）と、いまのフォルダの添付。CLI と手元の MCP が同じ操作をする。
// 本文は他の人が書いたデータ。どれを片付けるかは、利用者が決める。

import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { only, parseArgs, takeAll } from './cli-args.ts';
import { daemonCall, hubRequest } from './cli-client.ts';
import { textOrStdin } from './cli-io.ts';
import { loadConfig, type Project } from './config.ts';
import { ensureHome } from './files.ts';
import { field, listField } from './json.ts';
import { visible } from './lines.ts';
import { isWithin } from './paths.ts';
import { saveAttachments } from './received-files.ts';

/** 受信箱は対話中のエージェントが読む。利用者に見えない文字は、出力先が端末でなくても落とす */
function printForAgent(value: unknown): void {
  console.log(visible(JSON.stringify(value, null, 2)));
}

/** いまのフォルダが含まれる登録プロジェクト（入れ子なら深い方） */
export function projectHere(): Project {
  const here = realpathSync(process.cwd());
  let found: Project | null = null;
  for (const p of loadConfig(ensureHome()).projects) {
    if (isWithin(p.path, here) && (found === null || p.path.length > found.path.length)) found = p;
  }
  if (found === null) throw new Error('このフォルダは登録されていません。--project 名前 か --all を指定してください');
  return found;
}

/** 添付の指定。いまのフォルダから書けるように、常駐へは絶対パスで渡す */
export function attachmentsOf(paths: readonly string[]): { files: string[]; project: string } {
  if (paths.length === 0) return { files: [], project: '' };
  return { files: paths.map((path) => resolve(path)), project: projectHere().name };
}

export async function finishInbox(id: string, ok: boolean, body: string, paths: readonly string[]): Promise<void> {
  const request = attachmentsOf(paths);
  const files = request.files.length === 0 ? [] : listField(await daemonCall()('POST', '/upload', request), 'files');
  await hubRequest('POST', `/v1/inbox/${encodeURIComponent(id)}/done`, { ok, body, files });
}

/** 受信箱の一覧。`project` が null なら、この端末の全プロジェクト */
export async function inboxItems(project: string | null): Promise<readonly unknown[]> {
  const query = project === null ? '' : `?project=${encodeURIComponent(project)}`;
  return listField(await hubRequest('GET', `/v1/inbox${query}`, null), 'items');
}

/** 依頼を取り出して対応中にし、添付を保存する */
export async function takeInbox(id: string): Promise<{ item: unknown; savedFiles: string[] }> {
  const item = field(await hubRequest('POST', `/v1/inbox/${encodeURIComponent(id)}/take`, {}), 'item');
  return { item, savedFiles: await saveAttachments(id, listField(item, 'files')) };
}

export async function inbox(args: readonly string[]): Promise<void> {
  const [action] = args;
  if (action === 'take') {
    const [id = ''] = only(parseArgs(args.slice(1), [], []), 1);
    printForAgent(await takeInbox(id));
    return;
  }
  if (action === 'done') {
    const attached = takeAll(args.slice(1), '--file');
    const options = parseArgs(attached.rest, [], ['--fail']);
    const [id = '', text = ''] = only(options, 2);
    const body = textOrStdin(text);
    const ok = !options.values.has('--fail');
    await finishInbox(id, ok, body, attached.values);
    console.log('完了にして、結果を返しました');
    return;
  }
  const options = parseArgs(args, ['--project'], ['--all']);
  only(options, 0);
  const project = options.values.has('--all') ? null : (options.values.get('--project') ?? projectHere().name);
  printForAgent(await inboxItems(project));
}
