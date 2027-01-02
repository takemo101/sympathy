// OS の制限（Seatbelt・bubblewrap）が守る場所の一覧。F9。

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

/** 読ませない認証情報の置き場（ホームから）。wrangler のログインがあれば、ハブを配備し直せる */
export const CREDENTIAL_DIRS: readonly string[] = [
  '.ssh',
  '.aws',
  '.gnupg',
  '.wrangler',
  '.config/.wrangler',
  'Library/Preferences/.wrangler',
  // Linux の鍵束
  '.local/share/keyrings',
];

/** 制限の外で後から実行・読み込みされる設定の名前（`.git` は中の一部だけなので、別に見る） */
export const PROTECTED_NAME =
  /^(\.claude|\.codex|\.agents|\.mcp\.json|\.omp|\.pi|\.grok|\.gemini|\.opencode|opencode\.jsonc?)$/i;
