// 添えるファイルの読み取り（実際の sandbox-exec）と、受け取りの掃除。

import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LIMITS } from '../../shared/protocol.ts';
import { checkAttachment, readAttachment } from '../src/attachments.ts';
import { pruneInbox } from '../src/received-files.ts';

const BYTES = Buffer.from([0, 255, 10, 13, 128, 0, 7]);

describe('attaching project files', () => {
  let base: string;
  let root: string;
  let home: string;

  beforeEach(() => {
    base = realpathSync(mkdtempSync('/tmp/sy-at-'));
    root = join(base, 'project');
    home = join(base, 'state');
    for (const dir of ['project/out', 'project/.git', 'project/.ssh', 'state', 'outside'])
      mkdirSync(join(base, dir), { recursive: true });
    writeFileSync(join(root, 'out/video 1.mp4'), BYTES);
    writeFileSync(join(root, '.env'), 'secret');
    writeFileSync(join(root, '.git/config'), 'secret');
    writeFileSync(join(root, '.ssh/notes.txt'), 'secret');
    writeFileSync(join(root, 'server.PEM'), 'secret');
    writeFileSync(join(home, 'config.json'), 'secret');
    writeFileSync(join(base, 'outside/out.txt'), 'secret');
  });
  afterEach(() => rmSync(base, { recursive: true, force: true }));

  /** 残った写し（Linux は写しを作らない） */
  const copies = (): string[] => (existsSync(join(home, 'outbox')) ? readdirSync(join(home, 'outbox')) : []);

  const read = async (path: string): Promise<Buffer> =>
    Buffer.from(await readAttachment(root, home, checkAttachment(root, path).file));

  it('reads the bytes of a project file and leaves no copy behind', async () => {
    expect(checkAttachment(root, 'out/video 1.mp4').name).toBe('video 1.mp4');
    expect(await read('out/video 1.mp4')).toEqual(BYTES);
    expect(await read(join(root, 'out/video 1.mp4'))).toEqual(BYTES);
    expect(copies()).toEqual([]);
  });

  it('refuses files outside the project, secrets, .git, links to them and non-files', () => {
    symlinkSync(join(base, 'outside/out.txt'), join(root, 'link.txt'));
    symlinkSync(join(base, 'outside'), join(root, 'linked-dir'));
    symlinkSync(join(root, '.env'), join(root, 'env.txt'));
    writeFileSync(join(root, '.hidden'), 'x');
    execFileSync('/usr/bin/mkfifo', [join(root, 'pipe')]);
    writeFileSync(join(root, 'huge.bin'), '');
    truncateSync(join(root, 'huge.bin'), LIMITS.file + 1);
    for (const path of [
      '../outside/out.txt',
      join(base, 'outside/out.txt'),
      'link.txt',
      'linked-dir/out.txt',
      join(home, 'config.json'),
      '.env',
      'env.txt',
      'server.PEM',
      '.ssh/notes.txt',
      '.git/config',
      '.GIT/config',
      '.hidden',
      'out',
      'pipe',
      'huge.bin',
      'missing.txt',
    ])
      expect(() => checkAttachment(root, path), path).toThrow();
  });

  it.each([
    ['a link out of the project', 'outside/out.txt'],
    ['a link to the daemon settings', 'state/config.json'],
    ['a link to a secret file', 'project/.env'],
    ['a link into .git', 'project/.git/config'],
  ])('cannot read %s swapped in after the check', async (_label, target) => {
    const { file } = checkAttachment(root, 'out/video 1.mp4');
    rmSync(file);
    symlinkSync(join(base, target), file);
    await expect(readAttachment(root, home, file)).rejects.toThrow();
    expect(copies()).toEqual([]);
  });

  it('cannot read through a parent folder swapped for a link after the check', async () => {
    const { file } = checkAttachment(root, 'out/video 1.mp4');
    writeFileSync(join(base, 'outside/video 1.mp4'), 'secret');
    renameSync(join(root, 'out'), join(root, 'old'));
    symlinkSync(join(base, 'outside'), join(root, 'out'));
    await expect(readAttachment(root, home, file)).rejects.toThrow();
  });

  it('removes old inbox downloads saved directly under the message id', () => {
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const dir = join(home, 'inbox/m1');
    mkdirSync(dir, { recursive: true });
    for (const [name, age] of [
      ['1-old', LIMITS.fileDays + 1],
      ['2-new', LIMITS.fileDays - 1],
    ] as const) {
      writeFileSync(join(dir, name), 'x');
      const at = new Date(now - age * day);
      utimesSync(join(dir, name), at, at);
    }
    pruneInbox(home, now, ['api']);
    expect(readdirSync(dir)).toEqual(['2-new']);
  });

  it('removes received files only after the retention days', () => {
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    for (const [dir, age] of [
      ['inbox/api/old', LIMITS.fileDays + 1],
      ['inbox/api/new', LIMITS.fileDays - 1],
    ] as const) {
      mkdirSync(join(home, dir), { recursive: true });
      writeFileSync(join(home, dir, 'a'), 'x');
      const at = new Date(now - age * day);
      utimesSync(join(home, dir), at, at);
    }
    pruneInbox(home, now, ['api']);
    expect(existsSync(join(home, 'inbox/api/old'))).toBe(false);
    expect(existsSync(join(home, 'inbox/api/new/a'))).toBe(true);
  });

  it('removes a message folder once it is emptied, but keeps registered project folders', () => {
    const now = Date.now();
    const old = new Date(now - (LIMITS.fileDays + 1) * 24 * 60 * 60 * 1000);
    mkdirSync(join(home, 'inbox/m1'), { recursive: true });
    mkdirSync(join(home, 'inbox/api'), { recursive: true });
    writeFileSync(join(home, 'inbox/m1/1-a'), 'x');
    for (const path of ['inbox/m1/1-a', 'inbox/m1', 'inbox/api']) utimesSync(join(home, path), old, old);
    pruneInbox(home, now, ['api']);
    expect(readdirSync(join(home, 'inbox'))).toEqual(['api']);
  });
});
