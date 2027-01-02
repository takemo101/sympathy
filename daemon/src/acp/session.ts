// エージェントの会話 1 本：launch.ts の形で起こし、initialize → resume／new → モード → prompt。
// 返信にする文は、ターンの最後の道具の呼び出しより後の文（F7）。
// rikai の app/src/server/acp/runner.ts の接続の部分を移したもの。

import { homedir } from 'node:os';
import { ACTIVITIES, type Activity } from '../../../shared/protocol.ts';
import { VERSION } from '../files.ts';
import { field, textField } from '../json.ts';
import { AcpClosed, type AcpConnection, AcpRemote, AUTH_REQUIRED, connectAcp, START_MS } from './connection.ts';
import { AgentProblem, type LaunchSpec, prepareLaunch } from './launch.ts';
import { chooseOptions, type ModelOptions, setMode } from './options.ts';
import { allows, cancelledOutcome, kindLabel, outcomeOf, readToolCall, type ToolCall } from './permission.ts';
import { type AgentProfile, hasStaleLogin, MCP_NAME } from './profiles.ts';

/** 続きから始めようとして、エージェントが落ちた・応えなかった。本文はまだ渡していない */
export class ResumeFailed extends Error {}

export interface SessionSpec extends LaunchSpec {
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
  const launch = prepareLaunch(spec);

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
    if (call === null || collecting === null || cancelled) return cancelledOutcome();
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

  const connection: AcpConnection = connectAcp(launch, { onRequest, onNotify });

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
    await setMode(connection, profile, sessionId, opened);
    await chooseOptions(connection, spec, sessionId, opened, resumed !== null);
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
