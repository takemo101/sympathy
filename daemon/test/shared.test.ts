// 共有ファイル（F31）：エージェントの道具・CLI・手元の MCP（偽のハブ）。

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MACHINE } from './fake-hub.ts';
import { makeWorld, type World } from './harness.ts';

describe.skipIf(process.platform !== 'darwin')('shared files', () => {
  let world: World;
  beforeEach(async () => {
    world = await makeWorld();
  });
  afterEach(async () => {
    await world.close();
  });

  const done = (id: string) => world.hub.waitFor('done', (f) => f.id === id);
  const call = (tool: string, args: object): string => `@mcp ${tool} ${JSON.stringify(args)}`;
  const turn = async (lines: string[], attach = true): Promise<string> => {
    const rules = { common: '', role: '', readOnly: false, attach, model: '', effort: '' };
    const message = world.hub.deliver(
      { to: `${MACHINE}/api`, session: 's1', body: lines.join('\n') },
      [],
      [],
      [],
      rules,
    );
    return (await done(message.id)).body;
  };
  const stored = (name: string): string | undefined =>
    world.hub.files.get(world.hub.shared.get(name)?.fileId ?? '')?.bytes.toString();

  it('lets an agent create, fetch and update a shared file, refusing a stale base', async () => {
    const dir = await world.project('api');
    writeFileSync(join(dir, 'memo.md'), 'v1');
    await world.daemon();

    expect(await turn([call('save_shared_file', { name: 'memo.md', path: 'memo.md' })])).toContain('版 1');
    expect(world.hub.sharedScopes.at(-1)).toMatchObject({ session: 's1', project: 'api', base: null });
    expect(await turn([call('save_shared_file', { name: 'memo.md', base: 1, content: 'v2' })])).toContain('版 2');
    expect(stored('memo.md')).toBe('v2');
    const stale = await turn([call('save_shared_file', { name: 'memo.md', base: 1, content: 'old' })]);
    expect(stale).toContain('ほかの版が保存されています');
    expect(stale).toContain('"isError":true');
    expect(stored('memo.md')).toBe('v2');

    const got = await turn([call('get_shared_file', { name: 'memo.md' })]);
    expect(got).toContain('版 2');
    const path = /(\/[^"\\]+\/inbox\/api\/[^"\\]+\/memo\.md)/.exec(got)?.[1] ?? '';
    expect(readFileSync(path, 'utf8')).toBe('v2');
    expect(await turn([call('list_shared_files', {})])).toContain('memo.md\\t版 2');
  });

  it('tells the agent the version of a referenced shared file and how to save it', async () => {
    await world.project('api');
    await world.daemon();
    const ref = world.hub.addFile('memo.md', Buffer.from('v3'));
    const message = world.hub.deliver({ to: `${MACHINE}/api`, session: 's1', files: [{ ...ref, version: 3 }] });
    await done(message.id);
    const prompt = world.agentLog().find((e) => e.method === 'session/prompt')?.params.prompt as { text: string }[];
    expect(prompt[0]?.text).toMatch(/\/memo\.md（.*共有ファイル memo\.md の版 3）/);
    expect(prompt[0]?.text).toContain('save_shared_file');
  });

  it('refuses saving outside the project, ambiguous input, and when attachments are not allowed', async () => {
    const dir = await world.project('api');
    writeFileSync(join(dir, 'memo.md'), 'x');
    writeFileSync(join(dir, '../outside.txt'), 'secret');
    await world.daemon();
    for (const args of [
      { name: 'a.txt', path: '../outside.txt' },
      { name: 'a.txt', path: 'memo.md', content: 'x' },
      { name: 'a.txt' },
    ])
      expect(await turn([call('save_shared_file', args)])).toContain('"isError":true');
    expect(await turn([call('save_shared_file', { name: 'a.txt', content: 'x' })], false)).toContain(
      '許可されていません',
    );
    expect(world.hub.files.size).toBe(0);
    expect(world.hub.shared.size).toBe(0);
  });

  it('puts and gets from the command line without overwriting a file', async () => {
    const dir = await world.project('api');
    writeFileSync(join(dir, 'memo.md'), 'v1');
    const put = await world.cli(['shared', 'put', 'w1', 'memo.md', '--name', 'notes.md'], '', dir);
    expect(put).toMatchObject({ code: 0, stdout: '版 1\n' });
    expect(world.hub.sharedScopes.at(-1)).toMatchObject({ workspace: 'w1', name: 'notes.md', base: null });
    expect(world.hub.files.get('f1')?.project).toBe('@cli');
    expect((await world.cli(['shared', 'put', 'w1', 'memo.md', '--name', 'notes.md'], '', dir)).code).toBe(1);

    expect((await world.cli(['shared', 'get', 'w1', 'notes.md'], '', dir)).code).toBe(0);
    expect(readFileSync(join(dir, 'notes.md'), 'utf8')).toBe('v1');
    writeFileSync(join(dir, 'notes.md'), 'mine');
    const again = await world.cli(['shared', 'get', 'w1', 'notes.md'], '', dir);
    expect(again.stderr).toContain('上書きしません');
    expect(readFileSync(join(dir, 'notes.md'), 'utf8')).toBe('mine');
  });

  it('keeps the hand-run agent to its project folder and away from shared get and put', async () => {
    const dir = await world.project('api');
    writeFileSync(join(dir, '../outside.txt'), 'secret');
    const tool = async (name: string, args: object): Promise<string> => {
      const request = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } };
      return (await world.cli(['mcp', '--user'], `${JSON.stringify(request)}\n`, dir)).stdout;
    };
    for (const args of [
      ['shared', 'get', 'w1', 'a', '--out', '../x'],
      ['shared', 'put', 'w1', '../outside.txt'],
    ])
      expect(await tool('sympathy_command', { args })).toContain('get_shared_file と save_shared_file');
    expect(await tool('save_shared_file', { workspace: 'w1', name: 'a', path: '../outside.txt' })).toContain(
      '"isError":true',
    );
    expect(world.hub.files.size).toBe(0);
    expect(existsSync(join(dir, '../x'))).toBe(false);
  });
});
