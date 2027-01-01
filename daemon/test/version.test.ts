// `sympathy --version` が package.json の版を出す（版を上げるときに、片方だけ直すのを防ぐ）
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));

describe.skipIf(process.platform !== 'darwin')('sympathy --version', () => {
  it('--version と -v は、package.json の版を出す', () => {
    const { version } = JSON.parse(String(readFileSync(`${root}/package.json`, 'utf8'))) as { version: string };
    for (const flag of ['--version', '-v']) {
      const ran = spawnSync(process.execPath, [`${root}/daemon/src/main.ts`, flag], { encoding: 'utf8' });
      expect(ran.stdout).toBe(`sympathy ${version}\n`);
      expect(ran.status).toBe(0);
    }
  });
});
