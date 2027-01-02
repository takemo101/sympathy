// 常駐で動かすエージェントにできること：権限の確認への答え、OS の制限、エージェントごとの違い。

import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MACHINE } from './fake-hub.ts';
import { makeWorld, type World, worldHelpers } from './harness.ts';

describe('daemon', () => {
  let world: World;
  beforeEach(async () => {
    world = await makeWorld();
  });
  afterEach(async () => {
    await world.close();
  });

  const { done } = worldHelpers(() => world);

  it('answers permission requests by access', async () => {
    for (const [name, options] of [
      ['reader', []],
      ['writer', ['--write']],
    ] as const) {
      const dir = await world.project(name, ...options);
      writeFileSync(join(dir, 'README.md'), 'x');
      writeFileSync(join(dir, '.env'), 'S=1');
    }
    await world.daemon();
    const asks = [
      '@ask read README.md',
      '@ask read .env',
      '@ask edit .env',
      '@ask read /etc/hosts',
      '@ask edit README.md',
      '@ask execute',
      '@ask fetch',
      `@ask read ${join(world.state, 'config.json')}`,
      '@askmcp sympathy',
      '@askmcp elsewhere',
    ].join('\n');
    const answers = async (name: string): Promise<string[]> => {
      const message = world.hub.deliver({ to: `${MACHINE}/${name}`, body: asks });
      return (await done(message.id)).body.split('\n').map((line) => line.split(' => ')[1] ?? line);
    };
    // 順：中を読む・秘密を読む・秘密を書く・外を読む・書く・実行・取得・合言葉・sympathy の道具・ほかの道具
    expect(await answers('reader')).toEqual(['yes', 'no', 'no', 'no', 'no', 'no', 'no', 'no', 'yes', 'no']);
    expect(await answers('writer')).toEqual(['yes', 'no', 'no', 'yes', 'yes', 'yes', 'yes', 'no', 'yes', 'yes']);
  });

  it('runs the agent inside the sandbox', async () => {
    const reader = await world.project('reader');
    const writer = await world.project('writer', '--write');
    await world.daemon();
    const config = join(world.state, 'config.json');
    const script = `@sh cat ${config}\n@sh echo x > made.txt && echo wrote`;
    const read = await done(world.hub.deliver({ to: `${MACHINE}/reader`, body: script }).id);
    expect(read.body).not.toContain('test-key');
    expect(existsSync(join(reader, 'made.txt'))).toBe(false);
    const write = await done(world.hub.deliver({ to: `${MACHINE}/writer`, body: script }).id);
    expect(write.body).not.toContain('test-key');
    expect(existsSync(join(writer, 'made.txt'))).toBe(true);
  });
});

describe('agent specifics', () => {
  let world: World;
  beforeEach(async () => {
    world = await makeWorld({ CLAUDE_CODE_OAUTH_TOKEN: 'token-from-env' });
  });
  afterEach(async () => {
    await world.close();
  });

  const run = async (project: string, body: string) => {
    const message = world.hub.deliver({ to: `${MACHINE}/${project}`, body });
    return world.hub.waitFor('done', (f) => f.id === message.id);
  };

  it('lets codex read by verified commands and names what it refused', async () => {
    const dir = await world.project('cx', '--agent', 'codex');
    writeFileSync(join(dir, 'README.md'), 'x');
    await world.daemon();
    expect(await run('cx', '@codex cat README.md')).toMatchObject({ ok: true, body: 'ran cat README.md' });
    const refused = await run('cx', '@codex touch made');
    expect(refused.ok).toBe(false);
    expect(refused.body).toContain('コマンドの実行');
  });

  it('gives the claude token only to claude and never reports it', async () => {
    await world.project('cl', '--agent', 'claude');
    await world.project('cx', '--agent', 'codex');
    await world.project('ag');
    await world.daemon();
    expect((await run('cl', '@claude-token')).body).toBe('token=token-from-env');
    expect((await run('cx', '@claude-token')).body).toBe('token=-');
    expect((await run('ag', '@claude-token')).body).toBe('token=-');

    // 常駐中に保存すると、claude は起こし直して受け取る
    const saved = await world.cli(['claude-token'], 'sk-ant-oat01-saved\n');
    expect(saved.code).toBe(0);
    expect((await run('cl', '@claude-token')).body).toBe('token=sk-ant-oat01-saved');

    const failed = await run('cl', '@keychain');
    expect(failed.ok).toBe(false);
    expect(failed.body).toContain('sympathy claude-token');
    const status = await world.hub.waitFor('status', (f) =>
      f.projects.some((p) => p.name === 'cl' && p.error !== null),
    );

    const seen = [saved.stdout, JSON.stringify(status), (await world.cli(['status'])).stdout, world.daemonOutput()];
    for (const text of seen) expect(text).not.toContain('sk-ant-oat01-saved');

    expect((await world.cli(['claude-token'], '')).code).toBe(0);
    expect((await run('cl', '@claude-token')).body).toBe('token=token-from-env');
  });
});
