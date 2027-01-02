import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';

describe('config.json', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'sy-config-'));
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });
  const load = (access: unknown) => {
    writeFileSync(join(home, 'config.json'), JSON.stringify({ token: 't', access }));
    return loadConfig(home).access;
  };

  it('壊れたサービストークンは、なしにせず知らせる', () => {
    expect(load(null)).toBeNull();
    expect(load({ id: 'a.access', secret: 'b' })).toEqual({ id: 'a.access', secret: 'b' });
    for (const broken of [{ id: 'a' }, { id: 'a\nX: y', secret: 'b' }, 'a b']) {
      expect(() => load(broken)).toThrow('access の形が違います');
    }
  });
});
