// エージェントの会話 1 本：制限の中で起こし、initialize → resume／new → モード → prompt。
// 返信にする文は、ターンの最後の道具の呼び出しより後の文（F7）。
// rikai の app/src/server/acp/runner.ts の接続の部分を移したもの。

import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ACTIVITIES, type Access, type Activity } from '../../../shared/protocol.ts';
import { VERSION } from '../files.ts';
import { field, listField, textField } from '../json.ts';
import { AcpClosed, type AcpConnection, AcpRemote, connectAcp } from './connection.ts';
import { type ModelOptions, type Option, readOptions } from './options.ts';
import { allows, kindLabel, outcomeOf, readToolCall, type ToolCall } from './permission.ts';
import type { McpServer } from './pi.ts';
import { type AgentProfile, CLAUDE_TOKEN_ENV, hasStaleLogin, locateAgent, MCP_NAME, searchDirs } from './profiles.ts';
import { SANDBOX_EXEC, sandboxRules } from './sandbox.ts';

const START_MS = 60_000;
export const AUTH_REQUIRED = -32000;

/** 動かせなかった理由（本文もパスも含めない。状態としてハブに出る） */
export class AgentProblem extends Error {}

/** 続きから始めようとして、エージェントが落ちた・応えなかった。本文はまだ渡していない */
export class ResumeFailed extends Error {}

export interface SessionSpec {
  readonly profile: AgentProfile;
  /** プロジェクトの登録名 */
  readonly project: string;
  /** プロジェクトの実パス */
  readonly root: string;
  readonly access: Access;
  /** SYMPATHY_HOME の実パス */
  readonly privateDir: string;
  /** このプロジェクトの受け取ったファイルの置き場（読めるが書けない） */
  readonly inbox: string;
  readonly mcp: McpServer;
  /** 続きから始める会話の ID */
  readonly previous: string | null;
  /** claude に渡す長期トークン（claude 以外には渡さない） */
  readonly claudeToken: string | null;
  readonly onSession: (id: string) => void;
  /** 指定するモデルと思考の深さ。空なら指定しない。選べない値なら動かさない */
  readonly model: string;
  readonly effort: string;
  /** 指定がないときに、続きの会話を戻す値（エージェントの既定。分からなければ空） */
  readonly defaults: { readonly model: string; readonly effort: string };
  /** 選択肢が分かったら呼ぶ。`fresh` は新しい会話（`current` が既定値） */
  readonly onOptions: (options: ModelOptions, fresh: boolean) => void;
  /** 処理中の作業の種類が分かるたびに呼ぶ */
  readonly onActivity: (activity: Activity) => void;
}

export interface TurnResult {
  readonly stopReason: string;
  readonly text: string;
  /** このターンで拒否した道具の種類 */
  readonly rejected: readonly string[];
}

export interface AgentSession {
  prompt(text: string): Promise<TurnResult>;
  /** 会話を開き終える（モデルは呼ばない） */
  opened(): Promise<void>;
  cancel(): void;
  close(): void;
  readonly alive: boolean;
}

interface Collecting {
  text: string;
  readonly seen: Set<string>;
  readonly rejected: Set<string>;
}

/** ACP の道具の種類を、画面に出す作業の種類にする */
function activityOf(kind: string): Activity {
  if (kind === 'delete' || kind === 'move') return 'edit';
  return ACTIVITIES.find((a) => a === kind && a !== 'answer') ?? 'tool';
}

function checkLogin(profile: AgentProfile): void {
  if (hasStaleLogin(profile, homedir()))
    throw new AgentProblem(
      `${profile.label} のログインの期限が切れそうです。OS の制限の中では更新を保存できないので、この PC で ${profile.command} を一度起動して（切れたままなら /login）ログインを更新してください`,
    );
}

export function openSession(spec: SessionSpec): AgentSession {
  const { profile, root } = spec;
  checkLogin(profile);
  const located = locateAgent(profile, searchDirs());
  if (!located.ok) throw new AgentProblem(located.why);
  const bridge = profile.bridge === null ? null : profile.bridge(spec.privateDir, spec.previous, spec.mcp);
  const relocated = profile.relocateEnv === null ? null : join(spec.privateDir, 'db', profile.id, spec.project);
  if (relocated !== null) mkdirSync(relocated, { recursive: true, mode: 0o700 });
  const rules = sandboxRules({
    root,
    access: spec.access,
    userHome: homedir(),
    privateDir: spec.privateDir,
    readable: bridge === null ? [spec.inbox] : [spec.inbox, ...bridge.readable],
    writable: relocated === null ? [] : [relocated],
    stateDirs: profile.sessionDir === null ? profile.stateDirs : [...profile.stateDirs, profile.sessionDir(root)],
    stateFiles: profile.stateFiles,
    statePrefixes: profile.statePrefixes,
  });
  const env: Record<string, string> = {};
  for (const name of Object.keys(process.env)) {
    const value = process.env[name];
    // Claude Code の中から起こした常駐でも、入れ子とみなされないように
    if (value === undefined || name === 'CLAUDECODE') continue;
    // claude の認証は、ほかのエージェントに渡さない
    if (name === CLAUDE_TOKEN_ENV && profile.id !== 'claude') continue;
    env[name] = value;
  }
  for (const name of Object.keys(located.env)) env[name] = located.env[name] ?? '';
  if (bridge !== null) for (const name of Object.keys(bridge.env)) env[name] = bridge.env[name] ?? '';
  if (profile.id === 'claude' && spec.claudeToken !== null) env[CLAUDE_TOKEN_ENV] = spec.claudeToken;
  if (profile.relocateEnv !== null && relocated !== null) env[profile.relocateEnv] = relocated;
  env.PWD = root;

  let sessionId = '';
  let collecting: Collecting | null = null;
  let cancelled = false;
  let closing = false;
  const calls = new Map<string, ToolCall>();

  /** 新しい道具の呼び出しが現れたら、そこまでの文は返信にしない */
  const noteCall = (raw: unknown): ToolCall | null => {
    const call = readToolCall(raw, calls);
    if (call !== null && collecting !== null && !collecting.seen.has(call.id)) {
      collecting.seen.add(call.id);
      collecting.text = '';
    }
    return call;
  };

  const onNotify = (method: string, params: unknown): void => {
    if (method !== 'session/update' || collecting === null || textField(params, 'sessionId') !== sessionId) return;
    const update = field(params, 'update');
    const kind = textField(update, 'sessionUpdate');
    if (kind === 'agent_message_chunk') collecting.text += textField(field(update, 'content'), 'text');
    else if (kind === 'tool_call' || kind === 'tool_call_update') {
      const call = noteCall(update);
      if (call !== null) spec.onActivity(activityOf(call.kind));
    }
    if (kind === 'agent_message_chunk') spec.onActivity('answer');
    else if (kind === 'agent_thought_chunk') spec.onActivity('think');
  };

  const onRequest = (method: string, params: unknown): unknown => {
    if (method !== 'session/request_permission') return undefined;
    const call = noteCall(field(params, 'toolCall'));
    // 処理中のターンが無いときの確認は、許さない
    if (call === null || collecting === null || cancelled) return { outcome: { outcome: 'cancelled' } };
    const allow = allows(call, {
      access: spec.access,
      isSympathy: profile.isSympathy,
      privateDir: spec.privateDir,
      inbox: spec.inbox,
      root,
      readsByCommand: profile.readsByCommand,
    });
    if (!allow) collecting.rejected.add(kindLabel(call));
    return outcomeOf(allow, field(params, 'options'));
  };

  const args = ['-p', rules, located.file, ...profile.args, ...(bridge === null ? [] : bridge.args)];
  const connection: AcpConnection = connectAcp(
    { command: SANDBOX_EXEC, args, cwd: root, env, dialect: bridge === null ? null : bridge.dialect },
    { onRequest, onNotify },
  );

  /** 前の会話の続きから。できなければ null（新しく始める） */
  const resume = async (init: unknown, id: string, params: Record<string, unknown>): Promise<unknown> => {
    const capabilities = field(init, 'agentCapabilities');
    const method =
      field(field(capabilities, 'sessionCapabilities'), 'resume') !== undefined
        ? 'session/resume'
        : field(capabilities, 'loadSession') === true
          ? 'session/load'
          : null;
    if (method === null) return null;
    try {
      const result = await connection.request(method, { sessionId: id, ...params }, START_MS);
      return result ?? {};
    } catch (e) {
      // 会話が残っていない（消した・古い）。ログインの切れは、そのまま伝える
      if (e instanceof AcpRemote && e.code !== AUTH_REQUIRED) return null;
      // こちらで閉じた・取り消したのでなければ、同じ会話は毎回落ちうる
      if (e instanceof AcpClosed && !closing && !cancelled) throw new ResumeFailed(e.message);
      throw e;
    }
  };

  /** 書く前に聞いてくるモードにする。できなければ動かさない（モードの無いものは、そのまま） */
  const setMode = async (opened: unknown): Promise<void> => {
    const mode = profile.mode;
    if (mode === null) return;
    const modes = listField(field(opened, 'modes'), 'availableModes').map((m) => textField(m, 'id'));
    const config = listField(opened, 'configOptions').find(
      (o) => textField(o, 'category') === 'mode' || textField(o, 'id') === 'mode',
    );
    if (modes.includes(mode) || config === undefined) {
      try {
        await connection.request('session/set_mode', { sessionId, modeId: mode }, START_MS);
        return;
      } catch (e) {
        if (!(e instanceof AcpRemote)) throw e;
        // 設定の形で試す
      }
    }
    if (config !== undefined) {
      try {
        const params = { sessionId, configId: textField(config, 'id'), value: mode };
        await connection.request('session/set_config_option', params, START_MS);
        return;
      } catch (e) {
        if (!(e instanceof AcpRemote)) throw e;
      }
    }
    throw new AgentProblem(`${profile.label} を、確認を求めるモード（${mode}）にできないので、動かしません`);
  };

  /** モデル、次に思考の深さの順（モデルで、選べる深さが変わる） */
  const choose = async (opened: unknown, resumed: boolean): Promise<void> => {
    let options = readOptions(opened);
    if (options !== null) spec.onOptions(options, !resumed);
    const set = async (kind: 'model' | 'effort', label: string): Promise<void> => {
      const chosen = spec[kind];
      // 指定をやめたら、続きの会話は既定に戻す
      const wanted = chosen || (resumed ? spec.defaults[kind] : '');
      if (wanted === '') return;
      const option: Option | null = options?.[kind] ?? null;
      if (option === null || !option.choices.some((c) => c.value === wanted)) {
        if (chosen === '') return;
        throw new AgentProblem(`指定の${label}（${chosen}）は、${profile.label} で選べません。設定を直してください`);
      }
      if (option.current === wanted) return;
      let result: unknown;
      try {
        const params = { sessionId, configId: option.id, value: wanted };
        result = await connection.request('session/set_config_option', params, START_MS);
      } catch (e) {
        if (!(e instanceof AcpRemote)) throw e;
        throw new AgentProblem(`${profile.label} が${label}（${wanted}）の指定を受け付けません`);
      }
      options = readOptions(result) ?? options;
    };
    await set('model', 'モデル');
    await set('effort', '思考の深さ');
  };

  const start = async (): Promise<void> => {
    const init = await connection.request(
      'initialize',
      {
        protocolVersion: 1,
        // ファイル・端末はエージェントが自分で扱う（こちらは確認だけを受ける）
        clientCapabilities: {},
        clientInfo: { name: 'sympathy', title: 'sympathy', version: VERSION },
      },
      START_MS,
    );
    const params: Record<string, unknown> = {
      cwd: root,
      mcpServers: [{ name: MCP_NAME, command: spec.mcp.command, args: spec.mcp.args, env: spec.mcp.env }],
    };
    if (profile.meta !== null) params._meta = profile.meta;
    const previous = spec.previous;
    const resumed = previous === null ? null : await resume(init, previous, params);
    const opened = resumed ?? (await connection.request('session/new', params, START_MS));
    const id = resumed !== null && previous !== null ? previous : textField(opened, 'sessionId');
    if (id === '') throw new AgentProblem(`${profile.label} が会話を始められませんでした`);
    sessionId = id;
    spec.onSession(id);
    await setMode(opened);
    await choose(opened, resumed !== null);
  };
  const ready = start();
  // 失敗は prompt で受け取る
  ready.catch(() => {});

  return {
    opened: () => ready,
    async prompt(text) {
      // 会話を続けている間に、期限が来ることがある
      checkLogin(profile);
      await ready;
      // 起こしている間に中止を頼まれたものは、渡さない
      if (cancelled) return { stopReason: 'cancelled', text: '', rejected: [] };
      const turn: Collecting = { text: '', seen: new Set<string>(), rejected: new Set<string>() };
      collecting = turn;
      try {
        const asked = profile.toolHint === '' ? text : `${profile.toolHint}\n\n${text}`;
        const prompt = [{ type: 'text', text: asked }];
        const result = await connection.request('session/prompt', { sessionId, prompt }, 0);
        return { stopReason: textField(result, 'stopReason'), text: turn.text.trim(), rejected: [...turn.rejected] };
      } finally {
        collecting = null;
        cancelled = false;
      }
    },
    cancel() {
      cancelled = true;
      if (sessionId !== '') connection.notify('session/cancel', { sessionId });
    },
    close() {
      closing = true;
      connection.close();
    },
    get alive() {
      return connection.alive;
    },
  };
}
