// エージェントの実行ファイルの探し方：PATH とよくある置き場から。

import { accessSync, constants, existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import type { AgentProfile } from './profiles.ts';

/** `v24.15.0` を数として比べる（新しい順に並べるため） */
function newerFirst(a: string, b: string): number {
  const x = a.replace(/^v/, '').split('.');
  const y = b.replace(/^v/, '').split('.');
  for (let i = 0; i < 3; i += 1) {
    const difference = Number(y[i] ?? 0) - Number(x[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** よくある置き場（launchd や別のシェルから起こした常駐の PATH には無いことがある） */
function commonDirs(home: string): string[] {
  const nvm = join(home, '.nvm/versions/node');
  const versions = existsSync(nvm) ? readdirSync(nvm).sort(newerFirst) : [];
  return [
    ...['.local/bin', '.bun/bin', '.npm-global/bin', '.volta/bin', '.cargo/bin', '.deno/bin'].map((d) => join(home, d)),
    // 同じ作者の voice-control が入れたアダプター
    ...['claude', 'codex'].map((a) => join(home, '.voice-control/adapters', a, 'node_modules/.bin')),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    ...versions.map((v) => join(nvm, v, 'bin')),
  ];
}

/**
 * 探す場所（PATH → よくある置き場）。相対の場所は使わない：プロジェクトに置かれた実行ファイルを起こさない。
 * `SYMPATHY_AGENT_PATH_DIR` はテストで偽のエージェントに差し替えるためだけのもの
 */
export function searchDirs(path: string = process.env.PATH ?? ''): string[] {
  const only = process.env.SYMPATHY_AGENT_PATH_DIR;
  if (only !== undefined && only !== '') return [only];
  const dirs: string[] = [];
  for (const dir of [...path.split(delimiter), ...commonDirs(homedir())]) {
    if (isAbsolute(dir) && !dirs.includes(dir)) dirs.push(dir);
  }
  return dirs;
}

function findCommand(name: string, dirs: readonly string[]): string | null {
  for (const dir of dirs) {
    const file = join(dir, name);
    try {
      accessSync(file, constants.X_OK);
      return file;
    } catch {
      // 無い・動かせない：次の置き場を見る
    }
  }
  return null;
}

/** 起こせるなら実行ファイルと足す環境、起こせないなら直し方 */
export type Located =
  | { readonly ok: true; readonly file: string; readonly env: Record<string, string> }
  | { readonly ok: false; readonly why: string };

export function locateAgent(profile: AgentProfile, dirs: readonly string[]): Located {
  const env: Record<string, string> = { PATH: dirs.join(delimiter) };
  const extra = profile.env;
  if (extra !== null) for (const name of Object.keys(extra)) env[name] = extra[name] ?? '';
  const adapter = profile.adapter;
  if (adapter !== null) {
    const cli = findCommand(adapter.cli, dirs);
    if (cli === null) return { ok: false, why: `${adapter.cli} が入っていません` };
    env[adapter.env] = cli;
  }
  const file = findCommand(profile.command, dirs);
  if (file !== null) return { ok: true, file, env };
  return {
    ok: false,
    why:
      adapter === null
        ? `${profile.command} が入っていません`
        : `${profile.label} の ACP アダプターがありません（${adapter.install}）`,
  };
}
