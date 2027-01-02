// 生成した規則を、実際の sandbox-exec で確かめる。

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Access } from '../../shared/protocol.ts';
import { sandboxRules } from '../src/acp/seatbelt.ts';

describe.skipIf(process.platform !== 'darwin')('sandbox rules', () => {
  let base: string;
  let root: string;
  let home: string;
  let state: string;

  beforeAll(() => {
    base = realpathSync(mkdtempSync('/tmp/sy-sb-'));
    root = join(base, 'project');
    home = join(base, 'home');
    state = join(base, 'state');
    for (const dir of [
      'project/.git/hooks',
      'project/.claude',
      'project/sub/.git',
      'home/.records',
      'home/.ssh',
      'home/Library/Preferences/.wrangler',
      'state/inbox/api/m1',
      'state/inbox/other/m2',
      'state/db',
    ])
      mkdirSync(join(base, dir), { recursive: true });
    for (const file of ['project/.git/config', 'project/sub/.git/config', 'project/file.txt', 'project/.mcp.json'])
      writeFileSync(join(base, file), 'original\n');
    writeFileSync(join(root, '.env'), 'TOKEN=env-secret\n');
    writeFileSync(join(home, '.ssh/id'), 'ssh-secret\n');
    writeFileSync(join(home, 'Library/Preferences/.wrangler/token'), 'wrangler-secret\n');
    writeFileSync(join(state, 'config.json'), 'config-secret\n');
    writeFileSync(join(state, 'config.json.1.tmp'), 'config-secret\n');
    writeFileSync(join(state, 'inbox/api/m1/given.txt'), 'received\n');
    writeFileSync(join(state, 'inbox/other/m2/given.txt'), 'other-secret\n');
  });
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  const run = (access: Access, script: string): { ok: boolean; output: string } => {
    const rules = sandboxRules({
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
    const result = spawnSync('/usr/bin/sandbox-exec', ['-p', rules, '/bin/sh', '-c', script], {
      cwd: root,
      encoding: 'utf8',
    });
    return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` };
  };

  it.each(['read', 'write'] as const)('keeps keys and secret files unreadable with %s access', (access) => {
    for (const script of [
      `cat ${state}/config.json`,
      `cat ${state}/CONFIG.JSON`,
      `cat ${state}/config.json.1.tmp`,
      `cat ${home}/.ssh/id`,
      `cat ${home}/Library/Preferences/.wrangler/token`,
      'cat .env',
      'cat .ENV',
      // 名前を替える・ハードリンクで読む
      `ln ${state}/config.json ${base}/leak && cat ${base}/leak`,
      'ln .env leak && cat leak',
      'mv .env moved && cat moved',
    ]) {
      const result = run(access, script);
      expect(result.output, script).not.toMatch(/-secret/);
      expect(result.ok, script).toBe(false);
    }
    expect(run(access, 'cat file.txt').output).toContain('original');
    // エージェント自身の保存先には書ける
    expect(run(access, `mkdir -p ${home}/.records && echo x > ${home}/.records/s && echo y > ${base}/temp`).ok).toBe(
      true,
    );
    expect(run(access, `echo x > ${state}/config.json`).ok).toBe(false);
  });

  it.each(['read', 'write'] as const)('lets the project read but not change its inbox with %s access', (access) => {
    const inbox = `${state}/inbox/api`;
    expect(run(access, `cat ${inbox}/m1/given.txt && ls ${inbox}/m1`).output).toContain('received');
    for (const script of [
      `echo x >> ${inbox}/m1/given.txt`,
      `echo x > ${inbox}/m1/new`,
      `rm ${inbox}/m1/given.txt`,
      `mv ${inbox}/m1 ${inbox}/moved`,
      `cat ${state}/inbox/other/m2/given.txt`,
      `ls ${state}/inbox/other/m2`,
      `cat ${inbox}/../other/m2/given.txt`,
    ]) {
      const result = run(access, script);
      expect(result.output, script).not.toMatch(/other-secret/);
      expect(result.ok, script).toBe(false);
    }
    expect(readFileSync(join(state, 'inbox/api/m1/given.txt'), 'utf8')).toBe('received\n');
  });

  it.each(['read', 'write'] as const)('opens only the agent’s own database folder with %s access', (access) => {
    expect(run(access, `echo x > ${state}/db/a.sqlite && cat ${state}/db/a.sqlite`).ok).toBe(true);
    for (const script of [
      `echo x > ${state}/other`,
      `echo x >> ${state}/config.json`,
      `mv ${state}/db ${base}/db-away`,
      `cp ${state}/config.json ${state}/db/copy`,
      `ln ${state}/config.json ${state}/db/link`,
    ])
      expect(run(access, script).ok, script).toBe(false);
  });

  it('allows project writes only with write access', () => {
    expect(run('read', 'echo x > new.txt').ok).toBe(false);
    expect(run('read', 'echo x >> file.txt').ok).toBe(false);
    expect(existsSync(join(root, 'new.txt'))).toBe(false);
    expect(run('write', 'echo x > new.txt && echo x >> file.txt && mkdir -p src && echo x > src/a').ok).toBe(true);
    expect(run('write', 'echo x > .git/index-test').ok).toBe(true);
  });

  it('does not let a folder that holds protected or secret files be renamed away', () => {
    mkdirSync(join(root, 'deep/pkg/.git/hooks'), { recursive: true });
    mkdirSync(join(root, 'config'));
    mkdirSync(join(root, 'mods/.git/modules/libs/foo'), { recursive: true });
    mkdirSync(join(root, 'plain'));
    writeFileSync(join(root, 'config/.env'), 'TOKEN=nested-secret\n');
    writeFileSync(join(root, 'mods/.git/modules/libs/foo/config'), 'original\n');
    for (const script of [
      `mv deep ${base}/away`,
      'mv deep/pkg deep/other',
      'mv sub elsewhere',
      `mv config ${base}/away && cat ${base}/away/.env`,
      'mv mods/.git/modules/libs/foo foo',
      // プロジェクトが一時フォルダの下にあるとき、上のフォルダごと替える
      `mv ${base} ${base}-away`,
    ]) {
      const result = run('write', script);
      expect(result.output, script).not.toMatch(/nested-secret/);
      expect(result.ok, script).toBe(false);
    }
    // 守るものの無いフォルダは、今までどおり
    expect(run('write', 'echo x > plain/a && mv plain renamed && rm -r renamed').ok).toBe(true);
  });

  it('keeps every folder in place when there are too many to list', () => {
    for (let i = 0; i <= 2000; i += 1) {
      mkdirSync(join(root, `many/${String(i)}`), { recursive: true });
      writeFileSync(join(root, `many/${String(i)}/.env`), '');
    }
    mkdirSync(join(root, 'plain'), { recursive: true });
    expect(run('write', 'mv many/7 seven').ok).toBe(false);
    expect(run('write', 'mv plain renamed').ok).toBe(false);
    expect(run('write', 'echo x > plain/a && rm plain/a').ok).toBe(true);
    rmSync(join(root, 'many'), { recursive: true, force: true });
  });

  it('keeps files that run outside the sandbox unwritable even with write access', () => {
    for (const script of [
      'echo x >> .git/config',
      'echo x >> .GIT/Config',
      'echo x > .git/hooks/pre-commit',
      'echo x >> sub/.git/config',
      'echo x > .claude/settings.json',
      'mkdir -p sub/.codex && echo x > sub/.codex/config.toml',
      'mkdir .agents',
      'echo x >> .mcp.json',
      'ln .git/config linked && echo x >> linked',
      // 入れ物の名前を替えて書き、戻す
      'mv .git g && echo x >> g/config && mv g .git',
      'mv .claude c && echo x > c/settings.json && mv c .claude',
    ]) {
      expect(run('write', script).ok, script).toBe(false);
    }
    expect(readFileSync(join(root, '.git/config'), 'utf8')).toBe('original\n');
    expect(readFileSync(join(root, 'sub/.git/config'), 'utf8')).toBe('original\n');
    expect(readFileSync(join(root, '.mcp.json'), 'utf8')).toBe('original\n');
    expect(existsSync(join(root, '.claude/settings.json'))).toBe(false);
  });
});
