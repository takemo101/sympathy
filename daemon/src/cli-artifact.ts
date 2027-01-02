// `sympathy artifact …`：端末のキーで、ワークスペースの共有アーティファクトを扱う。

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { ARTIFACT_TOO_LARGE } from '../../shared/limit-text.ts';
import { LIMITS, utf8Length } from '../../shared/protocol.ts';
import { parseArgs } from './cli-args.ts';
import { hubRequest } from './cli-client.ts';
import { forTerminal, printJson } from './cli-io.ts';
import { USAGE } from './cli-usage.ts';
import { field, listField, textField } from './json.ts';

const of = (id: string): string => `/v1/artifacts/${encodeURIComponent(id)}`;

/** 名前を省いて公開するときは、ファイル名 */
export const nameFromFile = (path: string): string => basename(path).replace(/\.html?$/i, '');

/** ワークスペースの一覧の応え（`artifacts`） */
export function artifactList(workspace: string): Promise<unknown> {
  return hubRequest('GET', `/v1/artifacts?workspace=${encodeURIComponent(workspace)}`, null);
}

/** 最新の版（`html`・`version`） */
export function artifactSource(id: string): Promise<unknown> {
  return hubRequest('GET', of(id), null);
}

/** 新しく作るか、版を足す。ワークスペースを省くと、ハブが id から決める */
export function saveArtifact(body: Record<string, unknown>): Promise<unknown> {
  return hubRequest('POST', '/v1/artifacts', body);
}

export function artifactErrors(id: string): Promise<unknown> {
  return hubRequest('GET', `${of(id)}/errors`, null);
}

export async function artifactState(id: string): Promise<unknown> {
  return field(await hubRequest('GET', `${of(id)}/state`, null), 'state');
}

/** `value` が null なら、項目を消す */
export async function setArtifactState(id: string, key: string, value: string | null): Promise<void> {
  await hubRequest('POST', `${of(id)}/state`, { key, value });
}

export async function artifactDb(id: string, request: string): Promise<string> {
  return textField(await hubRequest('POST', `${of(id)}/db`, { request }), 'result');
}

export async function artifact(args: readonly string[]): Promise<void> {
  const action = args[0] ?? '';
  const options = parseArgs(args.slice(1), ['--name', '--id'], []);
  const [first = '', second = '', third] = options.positional;
  if (first === '') throw new Error(USAGE);
  if (action === 'list') printJson(listField(await artifactList(first), 'artifacts'));
  else if (action === 'publish') {
    const html = readFileSync(second, 'utf8');
    if (utf8Length(html) > LIMITS.artifact) throw new Error(ARTIFACT_TOO_LARGE);
    const name = options.values.get('--name') ?? nameFromFile(second);
    const id = options.values.get('--id') ?? '';
    console.log(textField(await saveArtifact({ workspace: first, id, name, html }), 'id'));
  } else if (action === 'get') process.stdout.write(forTerminal(textField(await artifactSource(first), 'html')));
  else if (action === 'errors') printJson(await artifactErrors(first));
  else if (action === 'state') printJson(await artifactState(first));
  else if (action === 'db') console.log(forTerminal(await artifactDb(first, second)));
  else if (action === 'set') {
    if (second === '') throw new Error(USAGE);
    await setArtifactState(first, second, third ?? null);
  } else throw new Error(USAGE);
}
