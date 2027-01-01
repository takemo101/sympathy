// 利用者の操作（CLI のコマンドと指定、MCP の道具）が、skill `sympathy` に書かれていることを確かめる。
// 機能を足したのに skill を直し忘れると、ここが落ちる（F30。手順と注意の中身は、人が見る）
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ADMIN_USAGE, USAGE } from '../src/cli-usage.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const skill = join(root, 'skills/sympathy');
const references = readdirSync(join(skill, 'references')).map((name) => `references/${name}`);
const text = ['SKILL.md', ...references].map((name) => String(readFileSync(join(skill, name), 'utf8'))).join('\n');

/** 使い方の 1 行が指すコマンド。`a|b` は、それぞれ */
function commands(usage: string): string[] {
  return [...usage.matchAll(/^ {2}sympathy (.+)$/gm)].flatMap(([, rest = '']) => {
    let found = [''];
    for (const word of rest.split(' ')) {
      if (!/^[a-z][a-z|-]*$/.test(word)) break;
      found = found.flatMap((head) => word.split('|').map((part) => `${head} ${part}`));
    }
    return found.filter((command) => command !== '').map((command) => `sympathy${command}`);
  });
}

const missing = (terms: readonly string[]): string[] =>
  [...new Set(terms)].filter((term) => !new RegExp(`(?<![\\w-])${term}(?![\\w-])`).test(text));

describe('skill sympathy', () => {
  it('使い方に載るコマンドと指定が、すべて書かれている', () => {
    const usage = `${USAGE}\n${ADMIN_USAGE}`;
    expect(missing(commands(usage))).toEqual([]);
    expect(missing([...usage.matchAll(/(?<![\w-])--?[a-z][a-z-]*/g)].map(([flag]) => flag))).toEqual([]);
  });

  it('SKILL.md が案内する参照は、すべてある。案内していない参照もない', () => {
    const linked = [...String(readFileSync(join(skill, 'SKILL.md'), 'utf8')).matchAll(/\]\((references\/[^)#]+)/g)];
    expect([...new Set(linked.map(([, path = '']) => path))].sort()).toEqual([...references].sort());
  });

  it.skipIf(process.platform !== 'darwin')('手元向けの MCP の道具が、すべて書かれている', () => {
    const home = mkdtempSync(join(tmpdir(), 'sy-skill-'));
    const ran = spawnSync(process.execPath, [join(root, 'daemon/src/main.ts'), 'mcp', '--user'], {
      encoding: 'utf8',
      env: { ...process.env, SYMPATHY_HOME: home },
      input: `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })}\n`,
      timeout: 20_000,
    });
    rmSync(home, { recursive: true, force: true });
    const answer = JSON.parse(ran.stdout) as { result: { tools: { name: string }[] } };
    const names = answer.result.tools.map((tool) => tool.name);
    expect(names.length).toBeGreaterThan(0);
    expect(missing(names)).toEqual([]);
  });
});
