// CLI でのハブへの login とプロジェクトの登録で、断るもの。

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeWorld, type World } from './harness.ts';

describe('cli', () => {
  let world: World;
  beforeEach(async () => {
    world = await makeWorld();
  });
  afterEach(async () => {
    await world.close();
  });

  it('refuses plain-text remote hubs and folders that would expose the home', async () => {
    const remote = await world.cli(['login', 'http://example.com'], 'k\n');
    expect(remote.code).toBe(1);
    const base = join(world.state, '..');
    for (const folder of [base, join(base, 'h'), world.state, '/']) {
      const ran = await world.cli(['add', folder, '--agent', 'agy', '--name', 'x']);
      expect(ran.code, folder).toBe(1);
    }
    expect((await world.cli(['list'])).stdout).toBe('');
  });

  it('registers omp only when the owner accepts the risk', async () => {
    const folder = join(world.state, '..', 'omp-project');
    mkdirSync(folder);
    const refused = await world.cli(['add', folder, '--agent', 'omp']);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain('--accept-risk');
    expect((await world.cli(['list'])).stdout).toBe('');
    expect((await world.cli(['add', folder, '--agent', 'omp', '--accept-risk'])).code).toBe(0);
    expect((await world.cli(['list'])).stdout).toContain('omp');
  });
});
