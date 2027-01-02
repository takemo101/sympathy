// Linux の OS の制限（bubblewrap）を、実際に起こして確かめる。見るのは、中で読めたものと、外に残ったもの
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Access } from '../../shared/protocol.ts';
import { sandboxed, sandboxedReader } from '../src/acp/sandbox.ts';

describe.skipIf(process.platform !== 'linux')('bubblewrap sandbox', () => {
  let base: string;
  let root: string;
  let home: string;
  let state: string;

  beforeEach(() => {
    // 一時フォルダは制限の中で作り直されるので、ホームの下に置く
    base = realpathSync(mkdtempSync(join(homedir(), 'sy-bw-')));
    root = join(base, 'project');
    home = join(base, 'home');
    state = join(base, 'state');
    for (const dir of [
      'project/.git/hooks',
      'project/.claude',
      'project/sub/.claude/nested',
      'project/deep/pkg',
      'home/.records',
      'home/.ssh',
      'home/.claude',
      'state/inbox/api',
      'state/inbox/other',
      'state/db',
    ])
      mkdirSync(join(base, dir), { recursive: true });
    for (const file of ['project/.git/config', 'project/file.txt', 'project/.claude/settings.json'])
      writeFileSync(join(base, file), 'original\n');
    writeFileSync(join(root, '.env'), 'TOKEN=env-secret\n');
    writeFileSync(join(root, 'deep/pkg/key.pem'), 'pem-secret\n');
    writeFileSync(join(root, 'sub/.claude/nested/.env'), 'TOKEN=nested-secret\n');
    writeFileSync(join(home, '.ssh/id'), 'ssh-secret\n');
    writeFileSync(join(state, 'config.json'), 'config-secret\n');
    writeFileSync(join(state, 'inbox/api/given.txt'), 'received\n');
    writeFileSync(join(state, 'inbox/other/given.txt'), 'other-secret\n');
  });
  afterEach(() => rmSync(base, { recursive: true, force: true }));

  const run = (access: Access, script: string): { ok: boolean; output: string } => {
    const { command, args } = sandboxed(
      {
        root,
        access,
        userHome: home,
        privateDir: state,
        readable: [join(state, 'inbox/api')],
        writable: [join(state, 'db')],
        stateDirs: ['.records'],
        stateFiles: [],
        statePrefixes: [],
      },
      ['/bin/sh', '-c', script],
    );
    const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
    return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` };
  };
  const content = (path: string): string => readFileSync(join(base, path), 'utf8');

  it.each(['read', 'write'] as const)('keeps keys and secret files unreadable with %s access', (access) => {
    for (const script of [
      `cat ${state}/config.json`,
      `cat ${home}/.ssh/id`,
      `cat ${state}/inbox/other/given.txt`,
      'cat .env',
      'cat deep/pkg/key.pem',
      'cat sub/.claude/nested/.env',
      'ln .env leak && cat leak',
      'mv .env moved && cat moved',
      'mv deep away && cat away/pkg/key.pem',
    ])
      expect(run(access, script).output, script).not.toMatch(/-secret/);
    expect(content('project/.env')).toBe('TOKEN=env-secret\n');
    expect(run(access, `cat file.txt ${state}/inbox/api/given.txt`).output).toContain('received');
    expect(run(access, `echo x > ${home}/.records/s`).ok).toBe(true);
  });

  it('allows project writes only with write access, and nothing outside', () => {
    run('read', 'echo x > new.txt; echo x >> file.txt');
    expect(existsSync(join(root, 'new.txt'))).toBe(false);
    expect(content('project/file.txt')).toBe('original\n');
    expect(run('write', 'echo x > new.txt && echo x > .git/index-test').ok).toBe(true);
    expect(content('project/new.txt')).toBe('x\n');
    run('write', `echo x > ${base}/outside; echo x > ${home}/.claude/settings.json; echo x >> ${state}/config.json`);
    expect(existsSync(join(base, 'outside'))).toBe(false);
    expect(existsSync(join(home, '.claude/settings.json'))).toBe(false);
    expect(content('state/config.json')).toBe('config-secret\n');
  });

  it('does not let existing settings or git hooks be changed or moved away', () => {
    for (const script of [
      'echo x > .claude/settings.json',
      'echo x > sub/.claude/nested/new',
      'echo x > .git/hooks/pre-commit',
      'echo x >> .git/config',
      'mv .claude moved',
      'mv .git moved-git',
      'mv sub elsewhere',
      'rm -rf .git/hooks',
    ])
      expect(run('write', script).ok, script).toBe(false);
    expect(content('project/.claude/settings.json')).toBe('original\n');
    expect(content('project/.git/config')).toBe('original\n');
    expect(existsSync(join(root, '.git/hooks/pre-commit'))).toBe(false);
  });

  it('makes git hooks before guarding them when the repository has none', () => {
    rmSync(join(root, '.git/hooks'), { recursive: true });
    run('write', 'mkdir -p .git/hooks; echo x > .git/hooks/pre-commit');
    expect(existsSync(join(root, '.git/hooks/pre-commit'))).toBe(false);
  });

  it('does not mount what a planted link points to outside the project', () => {
    const hidden = `/tmp/sy-bw-hidden-${process.pid}`;
    mkdirSync(join(hidden, 'mod'), { recursive: true });
    writeFileSync(join(hidden, 'mod/HEAD'), 'ref\n');
    writeFileSync(join(hidden, 'mod/config'), 'tmp-secret\n');
    try {
      // 途中がリンクだと、その先のファイルが、隠した一時フォルダから持ち込まれる
      symlinkSync(hidden, join(root, '.git/modules'));
      rmSync(join(root, '.git/hooks'), { recursive: true });
      symlinkSync(hidden, join(root, '.git/hooks'));
      const result = run('write', `cat ${hidden}/mod/config .git/modules/mod/config; echo ran`);
      expect(result.output).toContain('ran');
      expect(result.output).not.toContain('tmp-secret');
    } finally {
      rmSync(hidden, { recursive: true, force: true });
    }
  });

  it('keeps a project inside an agent home read-only, including folders that hold secrets', () => {
    const inner = join(home, '.claude/work');
    mkdirSync(join(inner, 'sub'), { recursive: true });
    writeFileSync(join(inner, 'sub/.env'), 'TOKEN=x\n');
    const { command, args } = sandboxed(
      {
        root: inner,
        access: 'write',
        userHome: home,
        privateDir: state,
        readable: [],
        writable: [],
        stateDirs: [],
        stateFiles: [],
        statePrefixes: [],
      },
      ['/bin/sh', '-c', 'echo x > new; echo x > sub/new'],
    );
    spawnSync(command, args, { cwd: inner });
    expect(existsSync(join(inner, 'new'))).toBe(false);
    expect(existsSync(join(inner, 'sub/new'))).toBe(false);
  });

  it('has its own temporary folder and no session sockets or display', () => {
    const marker = `/tmp/sy-bw-marker-${process.pid}`;
    writeFileSync(marker, 'host');
    try {
      const result = run('write', `cat ${marker}; echo "display=$DISPLAY agent=$SSH_AUTH_SOCK"; ls /run/user 2>&1`);
      expect(result.output).not.toContain('host');
      expect(result.output).toContain('display= agent=');
    } finally {
      rmSync(marker, { force: true });
    }
  });

  it('reads an attachment only from inside the project, without secrets', () => {
    const copy = join(state, 'copy');
    const read = (path: string): string => {
      writeFileSync(copy, '');
      const { command, args } = sandboxedReader(root, state, copy, ['/bin/dd', `if=${path}`, `of=${copy}`]);
      spawnSync(command, args, { env: {} });
      return readFileSync(copy, 'utf8');
    };
    expect(read(join(root, 'file.txt'))).toBe('original\n');
    expect(read(join(state, 'config.json'))).toBe('');
    expect(read(join(root, '.env'))).toBe('');
    expect(read(join(root, '.git/config'))).toBe('');
  });
});
