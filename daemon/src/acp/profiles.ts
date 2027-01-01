// エージェントごとの違い：起こし方・確認を求めてくるモード・自分の書く場所・sympathy の道具の見分け方。
// rikai の app/src/server/acp/profiles.ts を移したもの。
// 起こすのは利用者がこの PC に入れたものだけ（取りに行かない・ログインは各エージェントのものを使う）。
// 書ける場所は、rikai より狭い：エージェント自身が書く記録・認証・DB だけで、設定・拡張・hooks・プラグイン・実行ファイルも、
// 利用者のエージェントが次に従うキャッシュ（モデル一覧・道具の説明・shell の写し）も含めない（利用者が次にそのエージェントを
// 起こすと、制限の外で動く）。足すのは、無いと動かないことを確かめたものだけ。

import { accessSync, constants, existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { isFields } from '../../../shared/json.ts';
import type { AgentKind } from '../../../shared/protocol.ts';
import { readOptional } from '../files.ts';
import { field, parseJson, textField } from '../json.ts';
import { SECRET_GLOBS, type ToolCall } from './permission.ts';
import { type Bridge, type McpServer, piBridge } from './pi.ts';

export const MCP_NAME = 'sympathy';

/** `claude setup-token` の長期トークンを渡す環境変数（claude にだけ渡す） */
export const CLAUDE_TOKEN_ENV = 'CLAUDE_CODE_OAUTH_TOKEN';

export interface AgentProfile {
  readonly id: AgentKind;
  readonly label: string;
  readonly command: string;
  readonly args: readonly string[];
  /** command が別に入れるアダプターのとき：その入れ方と、包む本体（本体の場所を env で渡す） */
  readonly adapter: { readonly install: string; readonly cli: string; readonly env: string } | null;
  /** ログインの切れたときに打つもの */
  readonly login: string;
  /** 起こすときに足す環境変数 */
  readonly env: Readonly<Record<string, string>> | null;
  /** session/new・resume に足す `_meta` */
  readonly meta: Readonly<Record<string, unknown>> | null;
  /** 書く前に聞いてくるモード（できなければ動かさない）。null は、モードが無い */
  readonly mode: string | null;
  /** ACP を話さないもの：起動のたびに足す引数・環境・訳し役 */
  readonly bridge: ((privateDir: string, previous: string | null, mcp: McpServer) => Bridge) | null;
  /** 道具の呼び方の注意（依頼の文の前に添える。空なら無し） */
  readonly toolHint: string;
  readonly stateDirs: readonly string[];
  readonly stateFiles: readonly string[];
  readonly statePrefixes: readonly string[];
  /** DB や常駐の置き場を SYMPATHY_HOME の下（プロジェクトごと）に移す環境変数。利用者のものは書かせない */
  readonly relocateEnv: string | null;
  /** このプロジェクトの会話の記録の場所（ホームから）。ほかのプロジェクトの記録は書かせない */
  readonly sessionDir: ((root: string) => string) | null;
  /**
   * 利用者のエージェントが中のコマンドを実行するので、書かせないログインのファイル（ホームから）。
   * 制限の中では OAuth の更新を保存できないので、期限が切れそうなら起こさない（hasStaleLogin）
   */
  readonly logins: readonly string[];
  readonly isSympathy: (call: ToolCall) => boolean;
  /** ファイルもコマンドで読み、読むだけでも確認を求めてくる */
  readonly readsByCommand: boolean;
}

// omp が MCP の道具を使うコマンドの形。後ろに書けるのは、シェルが展開も区切りもしない語（文字・数字と `_./:=+-`）・'…'・`@-`（標準入力）だけ
const OMP_ARGS = String.raw`(?: +(?:[\p{L}\p{N}_./:=+-]+|@-(?=\s|$)|'[^']*'))*`;
// 後ろの `2>&1`（出力をまとめるだけ）と `|| true`（何もしない）は、付いていてもよい
const OMP_CALL = String.raw`mcp__sympathy_[a-z_]+${OMP_ARGS}(?: +2>&1)?(?: *\|\| *true)?`;
/** sympathy の道具か、区切りの線を出す echo を、`;` で並べたもの */
const OMP_CALLS = new RegExp(`^${OMP_CALL}(?: *; *(?:${OMP_CALL}|echo${OMP_ARGS}))*\\s*$`, 'u');
/** 道具 1 つに、<<'区切り'（中を展開しない）で入力を渡すもの。`cat <<'区切り' | 道具` の形も。区切りと中身は順に取り出す */
const OMP_HEREDOC = new RegExp(
  String.raw`^(?:${OMP_CALL} *<< *'(\w+)'|cat *<< *'(\w+)' *\| *${OMP_CALL}) *\n([\s\S]*)\n(\w+)\s*$`,
  'u',
);
/** omp のコマンドの道具の入力で、実行の環境を変えない欄（`env`・`cwd` があると、同じ文でも別のものが動きうる） */
const OMP_INPUT_KEYS: readonly string[] = ['command', 'timeout', 'i'];

/** sympathy の道具だけを使うコマンドか。`@`（ファイルを読んで渡す）・`"…"`・ほかのコマンドのあるものは、違う */
export function isOmpSympathyCommand(input: unknown): boolean {
  if (!isFields(input) || !Object.keys(input).every((key) => OMP_INPUT_KEYS.includes(key))) return false;
  const command = textField(input, 'command');
  if (OMP_CALLS.test(command)) return true;
  const found = OMP_HEREDOC.exec(command);
  if (found === null) return false;
  const tag = found[1] || found[2] || '';
  // 入力は、初めの区切りの行で終わる（その後ろがあれば、別のコマンド）
  return tag !== '' && found[4] === tag && !(found[3] ?? '').split('\n').includes(tag);
}

export const PROFILES: readonly AgentProfile[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    command: 'claude-agent-acp',
    args: [],
    adapter: {
      install: 'npm install -g @agentclientprotocol/claude-agent-acp',
      cli: 'claude',
      env: 'CLAUDE_CODE_EXECUTABLE',
    },
    login: 'claude auth login',
    env: null,
    // プロジェクトの設定（.claude/settings.json の hook・allow、.mcp.json）は読み込まない。秘密らしいファイルの Read は聞く
    meta: {
      claudeCode: {
        options: {
          settingSources: ['user'],
          strictMcpConfig: true,
          settings: { permissions: { ask: SECRET_GLOBS.map((g) => `Read(**/${g})`) } },
        },
      },
    },
    // 初めのモードは auto（聞かずに書く）
    mode: 'default',
    bridge: null,
    toolHint: '',
    // ~/.claude の session-env・shell-snapshots は、利用者の会話の shell が読み込む。~/.claude.json は MCP サーバーと許可を持つ
    stateDirs: ['.claude/debug', 'Library/Caches/claude-cli-nodejs'],
    stateFiles: ['.claude/.credentials'],
    statePrefixes: ['/private/tmp/claude-'],
    // Claude の付ける名前。200 字を超えると後ろがハッシュになるので、記録の置き場をまとめて開ける
    relocateEnv: null,
    sessionDir: (root) => {
      const name = root.replace(/[^a-zA-Z0-9]/g, '-');
      return name.length > 200 ? '.claude/projects' : `.claude/projects/${name}`;
    },
    logins: [],
    isSympathy: (c) => textField(field(field(c.meta, 'claudeCode'), 'mcpServer'), 'name') === MCP_NAME,
    readsByCommand: false,
  },
  {
    id: 'codex',
    label: 'Codex',
    command: 'codex-acp',
    args: [],
    adapter: { install: 'npm install -g @agentclientprotocol/codex-acp', cli: 'codex', env: 'CODEX_PATH' },
    login: 'codex login',
    env: null,
    meta: null,
    // read-only だけが、書く・実行する前に聞いてくる
    mode: 'read-only',
    bridge: null,
    toolHint: '',
    // ~/.codex の config.toml・hooks・rules・skills・plugins・cache（道具の説明）・models_cache.json（指示の文）・
    // shell_snapshots・tmp（PATH に入る実行ファイル）・sqlite（アプリの自動実行）は書かせない。
    // DB（積んだ指示・目標・記憶を持ち、開けないと起きない）は、別の置き場にする
    stateDirs: ['.codex/sessions', '.codex/archived_sessions', '.codex/log', '.codex/thread-writer-locks'],
    stateFiles: ['.codex/auth', '.codex/history.jsonl', '.codex/session_index.jsonl', '.codex/installation_id'],
    statePrefixes: [],
    relocateEnv: 'CODEX_SQLITE_HOME',
    sessionDir: null,
    logins: [],
    isSympathy: (c) => field(c.meta, 'is_mcp_tool_call') === true && textField(c.input, 'server') === MCP_NAME,
    readsByCommand: true,
  },
  {
    id: 'agy',
    label: 'agy',
    command: 'agy',
    args: ['acp'],
    adapter: null,
    login: 'agy login',
    env: null,
    meta: null,
    mode: 'default',
    bridge: null,
    toolHint: '',
    // ~/.gemini の設定・hooks・mcp_config・skills・plugins・knowledge・bin と、ほかの MCP の道具の説明は書かせない
    stateDirs: [
      '.gemini/antigravity-cli/annotations',
      '.gemini/antigravity-cli/brain',
      '.gemini/antigravity-cli/conversations',
      '.gemini/antigravity-cli/implicit',
      '.gemini/antigravity-cli/log',
      '.gemini/antigravity-cli/presence',
      '.gemini/antigravity-cli/crashes',
      '.gemini/antigravity-cli/mcp/sympathy',
    ],
    stateFiles: [
      '.gemini/antigravity-cli/antigravity-oauth-token',
      '.gemini/antigravity-cli/conversation_summaries.db',
      '.gemini/antigravity-cli/history.jsonl',
      '.gemini/antigravity-cli/installation_id',
      '.gemini/antigravity-cli/antigravity_state.pbtxt',
      '.gemini/antigravity-cli/jetski_state.pbtxt',
      '.gemini/projects.json',
    ],
    statePrefixes: [],
    relocateEnv: null,
    sessionDir: null,
    logins: [],
    isSympathy: (c) => c.name === 'call_mcp_tool' && textField(c.input, 'ServerName') === MCP_NAME,
    readsByCommand: false,
  },
  {
    id: 'omp',
    label: 'omp',
    command: 'omp',
    args: ['acp'],
    adapter: null,
    login: 'omp を起動して /login',
    env: null,
    meta: null,
    // コマンドは聞いてくるが、ファイルは聞かずに読み書きする（OS の制限だけが効く）
    mode: 'default',
    bridge: null,
    toolHint:
      "[sympathy] sympathy の道具は、`mcp__sympathy_<名前> - <<'JSON'`（次の行から引数の JSON、最後の行は JSON）の形のコマンドだけで呼ぶ（このコマンドは許可されます）。ほかのコマンド・パイプ・`$(…)` と一緒にしない。",
    // ~/.omp/agent の extensions・tools・skills・config.yml・models.db・skill-descriptions.db と、
    // ~/.omp の natives・plugins・cache・run（MCP の道具の説明の写し）は、次の omp が読み込む。
    // 常駐の置き場に書けないと MCP の道具（sympathy の道具）が使えないので、別の置き場にする
    stateDirs: ['.omp/agent/sessions', '.omp/agent/blobs', '.omp/logs'],
    // agent.db は、ログインの更新を保存する（保存できないと、利用者のログインが切れる）。中の API キーの `!コマンド` は
    // 利用者の omp が実行するので、登録には承知の指定が要る（cli-config.ts の --accept-risk）
    stateFiles: ['.omp/agent/agent.db'],
    statePrefixes: [],
    relocateEnv: 'OMP_DAEMON_DIR',
    sessionDir: null,
    logins: [],
    // MCP の道具を、コマンドの形（`mcp__sympathy_send …`）で使う
    isSympathy: (c) => isOmpSympathyCommand(c.input),
    readsByCommand: false,
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    command: 'opencode',
    args: ['acp'],
    adapter: null,
    login: 'opencode auth login',
    // 何も渡さないと、聞かずに書く・実行する。sympathy の道具だけは聞かない。
    // プロジェクトの設定（opencode.json の MCP など）とスキルは読ませない
    env: {
      OPENCODE_CONFIG_CONTENT: JSON.stringify({ permission: { '*': 'ask', [`${MCP_NAME}_*`]: 'allow' } }),
      OPENCODE_DISABLE_PROJECT_CONFIG: '1',
      OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: '1',
    },
    meta: null,
    mode: 'build',
    bridge: null,
    toolHint: '',
    // ~/.config/opencode・~/.opencode・~/.cache/opencode（プラグイン・実行ファイル）と、
    // share の下の snapshot（git の設定を持つ）、state の service.json（接続先）は書かせない。
    // auth.json の "wellknown" の項は、次の opencode が設定（MCP のコマンドも）を取りに行くので、書かせない
    stateDirs: ['.local/share/opencode/log', '.local/share/opencode/tool-output', '.local/state/opencode/locks'],
    stateFiles: ['.local/share/opencode/opencode.db'],
    statePrefixes: [],
    relocateEnv: null,
    sessionDir: null,
    logins: ['.local/share/opencode/auth.json'],
    isSympathy: () => false,
    readsByCommand: false,
  },
  {
    id: 'pi',
    label: 'pi',
    command: 'pi',
    // --no-approve：プロジェクトの .pi（拡張・設定）を読ませない。--no-mcp：利用者の MCP サーバーは起こさない
    args: ['--mode', 'rpc', '--no-approve', '--no-mcp'],
    adapter: null,
    login: 'pi を起動して /login',
    env: null,
    meta: null,
    mode: null,
    // 確認は、こちらの拡張が出す（読み込めなければ動かさない）。sympathy の道具は、拡張が自分の足したものと分かるので聞いてこない
    bridge: piBridge,
    toolHint: '[sympathy] sympathy の道具の名前には、`sympathy_` が付いています（例：`sympathy_list_peers`）。',
    // ~/.pi/agent の extensions・bin・npm・git・skills・settings.json・models-store.json（接続先）は、次の pi が読み込む。
    // auth.json の API キーの `!コマンド` は、次の pi が実行するので、書かせない
    stateDirs: ['.pi/agent/sessions'],
    // `.lock` のフォルダは、ログインや設定を読むのにも要る
    stateFiles: [
      '.pi/agent/auth.json.lock',
      '.pi/agent/models-store.json.lock',
      '.pi/agent/settings.json.lock',
      '.pi/agent/trust.json.lock',
    ],
    statePrefixes: [],
    relocateEnv: null,
    sessionDir: null,
    logins: ['.pi/agent/auth.json'],
    isSympathy: () => false,
    readsByCommand: false,
  },
  {
    id: 'grok',
    label: 'Grok',
    command: 'grok',
    // --no-leader：常駐のプロセスにつなぐと、フォルダと OS の制限が効かない。
    // --permission-mode：利用者の設定（always-approve）より先に効かせる
    args: ['--permission-mode', 'default', 'agent', '--no-leader', 'stdio'],
    adapter: null,
    login: 'grok login',
    env: null,
    meta: { yoloMode: false },
    mode: null,
    bridge: null,
    toolHint: '[sympathy] sympathy の道具の名前には、`sympathy__` が付いています（例：`sympathy__list_peers`）。',
    // ~/.grok の downloads・bin（本体）・hooks・config.toml・plugins・skills・models_cache.json（接続先）は書かせない
    stateDirs: ['.grok/sessions', '.grok/logs'],
    stateFiles: ['.grok/auth.json', '.grok/active_sessions'],
    statePrefixes: [],
    relocateEnv: null,
    sessionDir: null,
    logins: [],
    isSympathy: (c) =>
      textField(c.input, 'variant') === 'UseTool' && textField(c.input, 'tool_name').startsWith(`${MCP_NAME}__`),
    readsByCommand: false,
  },
];

/** 更新の要る前に 1 回のやりとりが終わる見込みの長さ */
const LOGIN_MARGIN_MS = 10 * 60_000;
/** これより前に切れたままのログインは、使っていないものとみなす（消し忘れで、ずっと起こせなくしない） */
const LOGIN_UNUSED_MS = 30 * 24 * 60 * 60_000;

/** 書かせないログインのファイルに、期限が切れそうな OAuth があるか。あれば、更新した新しいトークンが失われる */
export function hasStaleLogin(profile: AgentProfile, home: string): boolean {
  return profile.logins.some((file) => {
    const entries = parseJson(readOptional(join(home, file)) ?? '');
    return (
      isFields(entries) &&
      Object.keys(entries).some((provider) => {
        const entry = entries[provider];
        const expires = field(entry, 'expires');
        // 期限の無いもの（opencode の GitHub Copilot は 0）は、使っていないものと同じく通る
        return (
          textField(entry, 'type') === 'oauth' &&
          typeof expires === 'number' &&
          expires > Date.now() - LOGIN_UNUSED_MS &&
          expires < Date.now() + LOGIN_MARGIN_MS
        );
      })
    );
  });
}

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
export function searchDirs(): string[] {
  const only = process.env.SYMPATHY_AGENT_PATH_DIR;
  if (only !== undefined && only !== '') return [only];
  const dirs: string[] = [];
  for (const dir of [...(process.env.PATH ?? '').split(delimiter), ...commonDirs(homedir())]) {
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
