// `sympathy artifact …`：端末のキーで、ワークスペースの共有アーティファクトを扱う。

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { LIMITS, utf8Length } from '../../shared/protocol.ts';
import { parseArgs } from './cli-args.ts';
import { hubRequest } from './cli-client.ts';
import { printJson } from './cli-io.ts';
import { USAGE } from './cli-usage.ts';
import { field, listField, textField } from './json.ts';
import { visible } from './lines.ts';

export async function artifact(args: readonly string[]): Promise<void> {
  const action = args[0] ?? '';
  const options = parseArgs(args.slice(1), ['--name', '--id'], []);
  const [first = '', second = '', third] = options.positional;
  if (first === '') throw new Error(USAGE);
  const of = (id: string): string => `/v1/artifacts/${encodeURIComponent(id)}`;
  if (action === 'list') {
    const found = await hubRequest('GET', `/v1/artifacts?workspace=${encodeURIComponent(first)}`, null);
    printJson(listField(found, 'artifacts'));
  } else if (action === 'publish') {
    const html = readFileSync(second, 'utf8');
    if (utf8Length(html) > LIMITS.artifact) throw new Error('HTML は 1MB までです');
    const name = options.values.get('--name') ?? basename(second).replace(/\.html?$/i, '');
    const id = options.values.get('--id') ?? '';
    const done = await hubRequest('POST', '/v1/artifacts', { workspace: first, id, name, html });
    console.log(textField(done, 'id'));
  } else if (action === 'get') {
    const raw = textField(await hubRequest('GET', of(first), null), 'html');
    // 端末に出すときは、他の人が書いた制御文字で端末を操作させない
    process.stdout.write(process.stdout.isTTY === true ? visible(raw) : raw);
  } else if (action === 'errors') {
    printJson(await hubRequest('GET', `${of(first)}/errors`, null));
  } else if (action === 'state') {
    printJson(field(await hubRequest('GET', `${of(first)}/state`, null), 'state'));
  } else if (action === 'db') {
    const done = await hubRequest('POST', `${of(first)}/db`, { request: second });
    const result = textField(done, 'result');
    console.log(process.stdout.isTTY === true ? visible(result) : result);
  } else if (action === 'set') {
    if (second === '') throw new Error(USAGE);
    await hubRequest('POST', `${of(first)}/state`, { key: second, value: third ?? null });
  } else throw new Error(USAGE);
}
