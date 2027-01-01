// ワークスペースとセッションの操作。端末のキー（CLI）と管理者の鍵（`sympathy admin`）で同じ指定にする。

import { readFileSync } from 'node:fs';
import { only, onOff, parseArgs } from './cli-args.ts';
import { type HubRequest, hubRequest } from './cli-client.ts';
import { printJson } from './cli-io.ts';
import { USAGE } from './cli-usage.ts';
import { listField, textField } from './json.ts';

export async function workspaces(args: readonly string[]): Promise<void> {
  only(parseArgs(args, [], []), 0);
  printJson(listField(await hubRequest('GET', '/v1/workspaces', null), 'workspaces'));
}

/** `base` は、ワークスペースの口（端末のキーなら `/v1/workspaces`） */
export async function workspace(args: readonly string[], request: HubRequest, base: string): Promise<void> {
  const workspacePath = (id: string): string => `${base}/${encodeURIComponent(id)}`;
  const action = args[0] ?? '';
  const rest = args.slice(1);
  if (action === 'create') {
    const [name = ''] = only(parseArgs(rest, [], []), 1);
    console.log(textField(await request('POST', base, { name }), 'id'));
  } else if (action === 'update') {
    const options = parseArgs(rest, ['--name', '--instructions'], []);
    const [id = ''] = only(options, 1);
    const body: Record<string, unknown> = {};
    const name = options.values.get('--name');
    const instructions = options.values.get('--instructions');
    if (name !== undefined) body.name = name;
    if (instructions !== undefined) body.instructions = instructions === '-' ? readFileSync(0, 'utf8') : instructions;
    await request('POST', workspacePath(id), body);
  } else if (action === 'add' || action === 'remove') {
    const [id = '', ...addresses] = parseArgs(rest, [], []).positional;
    if (addresses.length === 0) throw new Error(USAGE);
    const body: Record<string, unknown> = {};
    body[action] = addresses;
    await request('POST', `${workspacePath(id)}/members`, body);
  } else if (action === 'member') {
    const options = parseArgs(rest, ['--role', '--read-only', '--attach', '--model', '--effort'], []);
    const [id = '', address = ''] = only(options, 2);
    const body: Record<string, unknown> = { address };
    const role = options.values.get('--role');
    const readOnly = options.values.get('--read-only');
    const attach = options.values.get('--attach');
    const model = options.values.get('--model');
    const effort = options.values.get('--effort');
    if (role !== undefined) body.role = role;
    if (readOnly !== undefined) body.readOnly = onOff(readOnly, '--read-only');
    if (attach !== undefined) body.attach = onOff(attach, '--attach');
    if (model !== undefined) body.model = model;
    if (effort !== undefined) body.effort = effort;
    await request('POST', `${workspacePath(id)}/member`, body);
  } else throw new Error(USAGE);
}

export async function session(args: readonly string[], request: HubRequest, base: string): Promise<void> {
  const workspacePath = (id: string): string => `${base}/${encodeURIComponent(id)}`;
  const action = args[0] ?? '';
  const options = parseArgs(args.slice(1), ['--title', '--talk'], []);
  const body: Record<string, unknown> = {};
  const title = options.values.get('--title');
  const talk = options.values.get('--talk');
  if (title !== undefined) body.title = title;
  if (talk !== undefined) body.talk = onOff(talk, '--talk');
  if (action === 'create') {
    const [id = ''] = only(options, 1);
    console.log(textField(await request('POST', `${workspacePath(id)}/sessions`, body), 'id'));
  } else if (action === 'update') {
    const [id = '', sessionId = ''] = only(options, 2);
    await request('POST', `${workspacePath(id)}/sessions/${encodeURIComponent(sessionId)}`, body);
  } else throw new Error(USAGE);
}
