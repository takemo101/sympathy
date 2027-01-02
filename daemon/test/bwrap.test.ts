// Linux の OS の制限（bubblewrap）を、実際に起こして確かめる。見るのは、中で読めたものと、外に残ったもの
import { execFileSync, spawnSync } from 'node:child_process';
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
import { sandboxed } from '../src/acp/sandbox.ts';
import type { SandboxSpec } from '../src/acp/spec.ts';
import { readAttachment } from '../src/attachments.ts';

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

  const spec = (access: Access): SandboxSpec => ({
    root,
    access,
    userHome: home,
    privateDir: state,
    readable: [join(state, 'inbox/api')],
    writable: [join(state, 'db')],
    stateDirs: ['.records'],
    stateFiles: [],
    statePrefixes: [],
  });
  const run = (access: Access, script: string): { ok: boolean; output: string } => {
    const { command, args } = sandboxed(spec(access), ['/bin/sh', '-c', `echo started; ${script}`]);
    const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
    // 制限の組み立てに失敗して何も起きなかったものを、「断った」と数えない
    expect(result.stdout, result.stderr).toContain('started');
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

  it('reads an attachment only from what may be attached, even if it was swapped after the check', async () => {
    mkdirSync(join(root, 'node_modules/pkg'), { recursive: true });
    writeFileSync(join(root, 'node_modules/pkg/.env'), 'TOKEN=module-secret\n');
    writeFileSync(join(root, 'gitfile'), 'x');
    symlinkSync('/usr/bin/env', join(root, 'to-system'));
    symlinkSync(join(state, 'config.json'), join(root, 'to-state'));
    symlinkSync(join(root, 'node_modules/pkg/.env'), join(root, 'to-secret'));
    symlinkSync(join(root, '.git/config'), join(root, 'to-git'));
    expect(Buffer.from(await readAttachment(root, state, join(root, 'file.txt'))).toString()).toBe('original\n');
    // 名前に改行のあるフォルダの中の `.git` も、全体の場所で確かめる
    mkdirSync(join(root, 'odd\n/.git'), { recursive: true });
    writeFileSync(join(root, 'odd\n/.git/config'), 'odd-secret\n');
    symlinkSync(join(root, 'odd\n/.git/config'), join(root, 'to-odd'));
    // 名前付きパイプやデバイスに差し替えられても、開かずに断る
    execFileSync('/usr/bin/mkfifo', [join(root, 'pipe')]);
    symlinkSync('/dev/zero', join(root, 'to-device'));
    for (const name of [
      'to-system',
      'to-state',
      'to-secret',
      'to-git',
      'to-odd',
      '.env',
      '.git/config',
      'pipe',
      'to-device',
    ])
      await expect(readAttachment(root, state, join(root, name)), name).rejects.toThrow('読めませんでした');
  });

  it('brings back only the program file from a temporary folder, not its neighbours', () => {
    const folder = mkdtempSync('/tmp/sy-bw-prog-');
    try {
      writeFileSync(join(folder, 'run'), '#!/bin/sh\necho started; cat "$(dirname "$0")/other"\n', { mode: 0o755 });
      writeFileSync(join(folder, 'other'), 'neighbour-secret\n');
      const { command, args } = sandboxed(spec('read'), [join(folder, 'run')]);
      const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
      expect(result.stdout).toContain('started');
      expect(result.stdout).not.toContain('neighbour-secret');
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('refuses projects whose mounts would cover the private ones, or hold an agent home', () => {
    // 置き場がまだ無くても、後から作られる
    for (const covering of ['/tmp', '/tmp/x', '/run', '/run/user', '/proc', '/dev/shm', join(home, '.local/share')])
      expect(() => sandboxed({ ...spec('write'), root: covering }, []), covering).toThrow();
    expect(() => sandboxed({ ...spec('read'), stateDirs: ['.claude/projects'] }, [])).toThrow();
    symlinkSync('/run', join(home, '.to-run'));
    expect(() => sandboxed({ ...spec('read'), stateDirs: ['.to-run'] }, [])).toThrow();
  });

  it('hides secrets inside git folders and guards a git folder named by a gitdir file', () => {
    writeFileSync(join(root, '.git/token.pem'), 'git-secret\n');
    mkdirSync(join(root, 'store/hooks'), { recursive: true });
    writeFileSync(join(root, 'store/config'), 'original\n');
    writeFileSync(join(root, 'store/HEAD'), 'ref\n');
    mkdirSync(join(root, 'linked'));
    writeFileSync(join(root, 'linked/.git'), 'gitdir: ../store\n');
    // `.git` で始まる別のフォルダの objects は、git の物体の置き場ではない
    mkdirSync(join(root, '.github/objects'), { recursive: true });
    writeFileSync(join(root, '.github/objects/key.pem'), 'github-secret\n');
    // 別の `gitdir:` ファイルを指すものは、たどらない
    mkdirSync(join(root, 'loop'));
    writeFileSync(join(root, 'loop/.git'), 'gitdir: .git\n');
    expect(run('read', 'cat .git/token.pem .github/objects/key.pem').output).not.toMatch(/-secret/);
    run('write', 'echo x > store/hooks/pre-commit; echo x >> store/config; mv store moved');
    expect(existsSync(join(root, 'store/hooks/pre-commit'))).toBe(false);
    expect(content('project/store/config')).toBe('original\n');
  });

  it('makes nothing outside the project when a git folder links there', () => {
    const outside = join(base, 'elsewhere');
    mkdirSync(join(outside, 'mod'), { recursive: true });
    writeFileSync(join(outside, 'mod/HEAD'), 'ref\n');
    symlinkSync(outside, join(root, '.git/modules'));
    run('write', 'true');
    expect(existsSync(join(outside, 'mod/hooks'))).toBe(false);
  });

  it('makes daemon socket folders before anyone uses them, even without the agent home', () => {
    run('read', 'true');
    expect(existsSync(join(home, '.codex/ipc'))).toBe(true);
    expect(existsSync(join(home, '.omp/run'))).toBe(true);
  });
});
