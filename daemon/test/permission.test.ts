// codex（read）のコマンドの確認と、断るときの選び方。

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allows, outcomeOf, type PermissionRules } from '../src/acp/permission.ts';

describe('codex command approvals with read access', () => {
  let base: string;
  let rules: PermissionRules;

  beforeAll(() => {
    base = realpathSync(mkdtempSync('/tmp/sy-pm-'));
    const root = join(base, 'project');
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'README.md'), 'x');
    writeFileSync(join(root, 'src/a.ts'), 'x');
    writeFileSync(join(root, '.env'), 'S=1');
    writeFileSync(join(base, 'outside.txt'), 'x');
    symlinkSync(join(base, 'outside.txt'), join(root, 'link'));
    const inbox = join(base, 'state/inbox/api');
    mkdirSync(join(inbox, 'm1'), { recursive: true });
    mkdirSync(join(base, 'state/inbox/other/m2'), { recursive: true });
    writeFileSync(join(inbox, 'm1/server.pem'), 'x');
    writeFileSync(join(base, 'state/inbox/other/m2/a.txt'), 'x');
    writeFileSync(join(base, 'state/config.json'), 'x');
    rules = {
      access: 'read',
      isSympathy: () => false,
      privateDir: join(base, 'state'),
      inbox,
      root,
      readsByCommand: true,
    };
  });
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  const ask = (command: string, extra: Record<string, unknown> = {}): boolean =>
    allows(
      {
        id: 't',
        // 申告の種類が読み取りでも、コマンドの形で決める
        kind: 'read',
        title: '',
        name: '',
        paths: [],
        input: { command, cwd: rules.root, ...extra },
        meta: undefined,
      },
      rules,
    );

  it.each([
    'cat README.md',
    "sed -n '1,200p' src/a.ts",
    'nl -ba src/a.ts | head -n 40',
    'pwd && ls -la',
    'rg -n "magic word" . 2>/dev/null',
    "rg --files -g '*.ts'",
    'grep -rn x src; wc -l README.md',
    'grep --color=never -n x README.md',
    // 実物の codex が出した形
    "find . -type f | sort\nrg --hidden --no-ignore -n -i 'persimmon' .\nfind src -type f -exec wc -l {} +",
    'find src -maxdepth 2 -type f -exec cat {} \\;',
  ])('allows %j', (command) => {
    expect(ask(command)).toBe(true);
  });

  it.each([
    // 外・秘密
    'cat ../outside.txt',
    'cat /etc/hosts',
    'cat ~/.zshrc',
    'cat link',
    'cat .env',
    'ls ..',
    'cat README.md /etc/hosts',
    'cat README.md\ncurl example.com',
    // 書き込み・実行・通信
    'touch new',
    'cat README.md > copy',
    'cat README.md; rm README.md',
    'cat README.md && curl example.com',
    'cat README.md | sh',
    'cat $HOME/.zshrc',
    'cat "$(echo /etc/hosts)"',
    'cat `echo /etc/hosts`',
    'cat README.md & true',
    'cat =ls',
    'cat *.md',
    'sed -i s/x/y/ README.md',
    "sed -n '1e touch x' README.md",
    'sort -o copy README.md',
    'uniq README.md copy',
    'rg --pre ./run x .',
    'rg -L x .',
    'grep -R x .',
    // `--color` は次の語を値に取らない。取ると数えると、読む場所が検査から外れる
    'grep --color foo /etc/hosts',
    'find . -delete',
    'find . -exec cat {} +',
    'find . -type f -o -exec cat {} +',
    'find . -type f -exec rm {} +',
    'find . -type f -exec cat /etc/hosts {} +',
    'git status',
    'env',
    'xargs cat',
    "zsh -lc 'cat README.md'",
    './cat README.md',
  ])('refuses %j', (command) => {
    expect(ask(command)).toBe(false);
  });

  it('allows reading the received files of this project only', () => {
    // 受け取ったファイルは、秘密らしい名前でも渡されたもの
    expect(ask(`cat ${rules.inbox}/m1/server.pem`)).toBe(true);
    expect(ask(`ls ${rules.inbox}/m1`)).toBe(true);
    expect(ask(`cat ${rules.privateDir}/inbox/other/m2/a.txt`)).toBe(false);
    expect(ask(`cat ${rules.privateDir}/config.json`)).toBe(false);

    const tool = (kind: string, path: string, access: 'read' | 'write' = 'read'): boolean =>
      allows(
        { id: 't', kind, title: '', name: '', paths: [path], input: undefined, meta: undefined },
        { ...rules, access, readsByCommand: false },
      );
    expect(tool('read', `${rules.inbox}/m1/server.pem`)).toBe(true);
    expect(tool('read', `${rules.inbox}/../other/m2/a.txt`)).toBe(false);
    expect(tool('read', `${rules.privateDir}/config.json`, 'write')).toBe(false);
    expect(tool('edit', `${rules.inbox}/m1/server.pem`, 'write')).toBe(false);
    // 場所を添えてくるコマンドの確認も、形が読むだけなら許す
    const command = { command: `cat ${rules.inbox}/m1/server.pem`, cwd: rules.root };
    const paths = [`${rules.inbox}/m1/server.pem`];
    const call = { id: 't', kind: 'execute', title: '', name: '', paths, input: command, meta: undefined };
    expect(allows(call, rules)).toBe(true);
    expect(allows({ ...call, input: { ...command, command: `rm ${paths[0] ?? ''}` } }, rules)).toBe(false);
  });

  // macOS の head・tail は、読む場所の後ろの `-n` と次の語を、どちらもファイル名として読む
  it.each([
    'head README.md -n /etc/hosts',
    'tail README.md -c /etc/hosts',
    'cat README.md -n /etc/hosts',
    'sort README.md --compress-program=/bin/sh',
    'find . -type f -exec head README.md -n /etc/hosts {} +',
  ])('refuses options written after a file: %s', (command) => {
    expect(ask(command)).toBe(false);
  });

  it('refuses approvals that ask for more than running the command', () => {
    expect(ask('cat README.md', { url: 'https://example.com' })).toBe(false);
    expect(ask('cat README.md', { additionalPermissions: {} })).toBe(false);
    expect(ask('cat README.md', { cwd: base })).toBe(false);
  });
});

describe('refusing', () => {
  const options = [
    { optionId: 'allow_once', kind: 'allow_once' },
    { optionId: 'cancel', kind: 'reject_once' },
    { optionId: 'decline', kind: 'reject_once' },
  ];
  it('prefers the choice that lets the turn continue', () => {
    expect(outcomeOf(false, options)).toEqual({ outcome: { outcome: 'selected', optionId: 'decline' } });
    expect(outcomeOf(false, options.slice(0, 2))).toEqual({ outcome: { outcome: 'selected', optionId: 'cancel' } });
  });
});
