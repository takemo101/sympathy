// OS の制限（Seatbelt・bubblewrap）が守る場所の一覧と、その中身の読み方。F9。

import { type Dirent, readdirSync } from 'node:fs';
import { errorCode } from '../files.ts';

/** 制限の外で動き続ける常駐（omp の daemon・Tern・Codex のアプリ）の置き場。つなぐと、この制限のかからないところでコマンドを起こせる */
export const DAEMON_DIRS: readonly string[] = ['.omp/run', 'Library/Application Support/Tern', '.codex/ipc'];

/**
 * 利用者がエージェントを起こすと、読み込む・実行する・従うものの置き場（ホームから）。どのエージェントを動かすときも、
 * プロジェクトや一時フォルダと重なっていても、書かせない。開けるのは、動かしているエージェントの記録・認証の場所だけ
 */
export const AGENT_HOMES: readonly string[] = [
  '.claude',
  '.config/claude',
  '.cache/claude',
  '.local/share/claude',
  '.codex',
  '.gemini',
  '.agents',
  '.omp',
  '.pi',
  '.grok',
  '.opencode',
  '.config/opencode',
  '.cache/opencode',
  '.local/share/opencode',
  '.local/state/opencode',
  '.local/bin',
  '.bun/bin',
  'Library/Application Support/Tern',
];

/** 同じ扱いのファイル（同じ頭の一時ファイル・控えも）。利用者の MCP サーバー・信頼したフォルダ・許可がある */
export const AGENT_FILES: readonly string[] = ['.claude.json'];

/** 上の 2 つ */
export const AGENT_PATHS: readonly string[] = [...AGENT_HOMES, ...AGENT_FILES];

/** 読ませない認証情報の置き場（ホームから）。wrangler のログインがあれば、ハブを配備し直せる */
export const CREDENTIAL_DIRS: readonly string[] = [
  '.ssh',
  '.aws',
  '.gnupg',
  '.wrangler',
  '.config/.wrangler',
  'Library/Preferences/.wrangler',
];

/**
 * 制限の外で後から実行・読み込みされる設定の名前（正規表現の型。`.git` は中の一部だけなので、別に見る）。
 * 1 組が Seatbelt の規則 1 つになる
 */
export const PROTECTED_GROUPS: readonly string[] = [
  '\\.claude|\\.codex|\\.agents|\\.mcp\\.json',
  '\\.omp|\\.pi|\\.grok|\\.gemini|\\.opencode|opencode\\.jsonc?',
];

export const PROTECTED_NAME = new RegExp(`^(${PROTECTED_GROUPS.join('|')})$`, 'i');

/** 守るものを探すための、フォルダの中身。無い・フォルダでない・読めないもの（中のエージェントも読めない）は空 */
export function entriesOf(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(errorCode(e))) return [];
    throw e;
  }
}
