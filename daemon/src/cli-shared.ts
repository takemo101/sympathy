// `sympathy shared …`：端末のキーで、ワークスペースの共有ファイル（F31）を扱う。手元の MCP も同じ操作を使う。

import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { CLI_PROJECT, isFileName, LIMITS } from '../../shared/protocol.ts';
import { only, parseArgs } from './cli-args.ts';
import { hubRequest } from './cli-client.ts';
import { printJson } from './cli-io.ts';
import { USAGE } from './cli-usage.ts';
import { loadConfig } from './config.ts';
import { ensureHome, errorCode } from './files.ts';
import { downloadFile, uploadFile } from './hub.ts';
import { field, listField } from './json.ts';
import { baseOf, sharedRef } from './shared-files.ts';

const of = (workspace: string): string => `workspace=${encodeURIComponent(workspace)}`;

export async function sharedFiles(workspace: string): Promise<readonly unknown[]> {
  return listField(await hubRequest('GET', `/v1/shared?${of(workspace)}`, null), 'files');
}

/** 最新の版 */
export async function sharedLatest(workspace: string, name: string): Promise<ReturnType<typeof sharedRef>> {
  return sharedRef(await hubRequest('GET', `/v1/shared/file?name=${encodeURIComponent(name)}&${of(workspace)}`, null));
}

/** 中身を預けて、版を保存する。返すのは新しい版の番号 */
export async function saveShared(
  workspace: string,
  name: string,
  base: number | null,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<number> {
  if (!isFileName(name)) throw new Error(`共有ファイルの名前にできません：${name}`);
  const { hub, key, access } = loadConfig(ensureHome());
  if (hub === null || key === null) throw new Error('先に sympathy login してください');
  const file = await uploadFile(hub, key, access, CLI_PROJECT, name, bytes);
  const done = await hubRequest('POST', '/v1/shared', { workspace, name, file, base });
  return Number(field(done, 'version'));
}

async function get(workspace: string, name: string, out: string | undefined): Promise<void> {
  const ref = await sharedLatest(workspace, name);
  const path = resolve(out ?? ref.name);
  const { hub, key, access } = loadConfig(ensureHome());
  const bytes = await downloadFile(hub ?? '', key ?? '', access, ref.id);
  try {
    writeFileSync(path, bytes, { flag: 'wx' });
  } catch (e) {
    if (errorCode(e) === 'EEXIST') throw new Error(`既にあるので、上書きしません：${path}（--out で別の場所を指定）`);
    throw e;
  }
  console.log(`${path}（版 ${String(ref.version)}）`);
}

export async function shared(args: readonly string[]): Promise<void> {
  const action = args[0] ?? '';
  const rest = args.slice(1);
  if (action === 'list') {
    const [workspace = ''] = only(parseArgs(rest, [], []), 1);
    printJson(await sharedFiles(workspace));
  } else if (action === 'get') {
    const options = parseArgs(rest, ['--out'], []);
    const [workspace = '', name = ''] = only(options, 2);
    await get(workspace, name, options.values.get('--out'));
  } else if (action === 'put') {
    const options = parseArgs(rest, ['--name', '--base'], []);
    const [workspace = '', path = ''] = only(options, 2);
    const given = options.values.get('--base');
    const base = baseOf(given === undefined ? undefined : Number(given));
    const info = statSync(path);
    if (!info.isFile()) throw new Error(`通常のファイルではありません：${path}`);
    if (info.size > LIMITS.file) throw new Error(`1 ファイルは ${String(LIMITS.file / 1024 / 1024)}MB までです`);
    const name = options.values.get('--name') ?? basename(path);
    console.log(`版 ${String(await saveShared(workspace, name, base, readFileSync(path)))}`);
  } else throw new Error(USAGE);
}
