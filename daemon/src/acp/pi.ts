// pi の RPC（`pi --mode rpc`：1 行 1 つの JSON の命令・応答・出来事）と ACP の訳し役。接続（connection.ts）と会話（session.ts）は、
// 相手が pi でも ACP のまま。pi には ACP も道具の前の確認も無いので、起動のたびに小さな拡張を読ませる：
//   sympathy の道具（`sympathy mcp` の tools/list のまま）を足し、ほかのすべての道具の前に confirm を出す → ここで ACP の確認に訳す。
// rikai の app/src/server/acp/pi.ts を移したもの。

import { randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { type Fields, isFields } from '../../../shared/json.ts';
import { writePrivate } from '../files.ts';
import { field, listField, parseJson, textField } from '../json.ts';

/** 訳した結果：相手へ書く行と、こちら（ACP）へ届けるもの */
export interface Translated {
  readonly toAgent: readonly Fields[];
  readonly toClient: readonly Fields[];
}

export interface Dialect {
  outgoing(message: Fields): Translated;
  incoming(record: Fields): Translated;
}

/** `session/new` の mcpServers と同じもの（拡張が、これで `sympathy mcp` を起こす） */
export interface McpServer {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: readonly { readonly name: string; readonly value: string }[];
}

/** ACP を話さない相手を起こすときに足すもの */
export interface Bridge {
  readonly args: readonly string[];
  readonly env: Record<string, string>;
  /** エージェントが読めるが書けない場所（読ませる拡張の置き場） */
  readonly readable: readonly string[];
  readonly dialect: Dialect;
}

const GATE = 'sympathy-gate';
const MCP_ENV = 'SYMPATHY_PI_MCP';

/**
 * pi に読ませる拡張。確認を先に置き、命令 GATE は最後に足す：道具の一覧が取れずに終わると命令が現れず、
 * initialize が失敗する（確認の無い pi も、道具の無い pi も動かさない）
 */
export const PI_EXTENSION = `import { spawn } from 'node:child_process';

export default async function (pi) {
  const spec = JSON.parse(process.env.${MCP_ENV});
  // pi が動かすコマンドには渡さない
  delete process.env.${MCP_ENV};
  const own = new Set();
  pi.on('tool_call', async (event, ctx) => {
    if (own.has(event.toolName)) return;
    let allowed = false;
    try {
      const detail = JSON.stringify({ id: event.toolCallId, input: event.input ?? {} });
      allowed = await ctx.ui.confirm('${GATE}:' + event.toolName, detail);
    } catch {
      allowed = false;
    }
    if (allowed !== true) return { block: true, reason: 'sympathy: この操作は許可されていません' };
  });

  const env = Object.fromEntries(spec.env.map((e) => [e.name, e.value]));
  const server = spawn(spec.command, spec.args, { env, stdio: ['pipe', 'pipe', 'ignore'] });
  const waiting = new Map();
  let sent = 0;
  let rest = '';
  let dead = null;
  const fail = (why) => {
    dead = new Error(why);
    for (const w of waiting.values()) w.reject(dead);
    waiting.clear();
  };
  server.on('error', (e) => fail('sympathy mcp: ' + e.message));
  server.on('exit', () => fail('sympathy mcp が終了しました'));
  server.stdin.on('error', (e) => fail('sympathy mcp: ' + e.message));
  server.stdout.setEncoding('utf8');
  server.stdout.on('data', (chunk) => {
    const lines = (rest + chunk).split('\\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      if (line === '') continue;
      const message = JSON.parse(line);
      const w = waiting.get(message.id);
      if (!w) continue;
      waiting.delete(message.id);
      if (message.result) w.resolve(message.result);
      else w.reject(new Error(message.error?.message ?? 'sympathy mcp: エラー'));
    }
  });
  const rpc = (method, params) => {
    if (dead) return Promise.reject(dead);
    const { promise, resolve, reject } = Promise.withResolvers();
    const id = ++sent;
    waiting.set(id, { resolve, reject });
    server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\\n');
    return promise;
  };

  await rpc('initialize', { protocolVersion: '2025-06-18' });
  for (const tool of (await rpc('tools/list', {})).tools) {
    const name = 'sympathy_' + tool.name;
    own.add(name);
    pi.registerTool({
      name,
      label: name,
      description: tool.description,
      promptSnippet: tool.description,
      parameters: tool.inputSchema,
      async execute(_id, args) {
        const r = await rpc('tools/call', { name: tool.name, arguments: args });
        if (r.isError) throw new Error(r.content.map((c) => c.text).join('\\n'));
        return { content: r.content, details: {} };
      },
    });
  }
  pi.registerCommand('${GATE}', { description: 'sympathy', handler: async () => {} });
}
`;

/** pi の組み込みの道具 → ACP の種類（ほかは other ＝ read では断る） */
function kindOf(name: string): string {
  if (name === 'read' || name === 'ls' || name === 'grep' || name === 'find') return 'read';
  if (name === 'write' || name === 'edit') return 'edit';
  return name === 'bash' ? 'execute' : 'other';
}

/** sympathy の道具は、拡張が確認を出さずに通す。それ以外はすべて、ここを通って permission.ts が決める */
function toolCall(id: unknown, name: string, input: unknown): Fields {
  const kind = kindOf(name);
  // 場所を省いた ls・grep・find は、プロジェクトの全体
  const given = textField(input, 'path');
  const file = given !== '' ? given : kind === 'read' && name !== 'read' ? '.' : '';
  const command = textField(input, 'command');
  return {
    toolCallId: id,
    kind,
    name,
    title: command !== '' ? command : file !== '' ? `${name} ${file}` : name,
    rawInput: input,
    locations: file !== '' ? [{ path: file }] : [],
  };
}

const toClient = (message: Fields): Translated => ({ toAgent: [], toClient: [message] });
const toAgent = (message: Fields): Translated => ({ toAgent: [message], toClient: [] });
const nothing: Translated = { toAgent: [], toClient: [] };

/** 送った命令の応答が来たときにすること */
type Step = (record: Fields) => Translated;

export function piDialect(): Dialect {
  const steps = new Map<string, Step>();
  let sent = 0;
  let session = '';
  let messages = 0;
  /** 答えを待っている session/prompt の番号 */
  let prompting: unknown;
  let stop = 'end_turn';
  let failure: string | null = null;

  const command = (type: string, fields: Fields, step: Step | null): Translated => {
    sent += 1;
    const id = `sympathy-${sent}`;
    if (step !== null) steps.set(id, step);
    const record: Record<string, unknown> = { id, type };
    for (const key of Object.keys(fields)) record[key] = fields[key];
    return toAgent(record);
  };
  const reply = (id: unknown, result: Fields): Translated => toClient({ id, result });
  const fail = (id: unknown, message: string): Translated => {
    // 鍵・ログインの無いときの pi の文
    const code = /no api key|not logged in|\/login|unauthorized|\b401\b/i.test(message) ? -32000 : -32603;
    return toClient({ id, error: { code, message: message === '' ? 'pi がエラーを返しました' : message } });
  };
  const update = (value: Fields): Translated =>
    toClient({ method: 'session/update', params: { sessionId: session, update: value } });

  /**
   * モデルと思考の深さを、ACP の configOptions の形にする。深さは、いまのモデルで選べるもの。
   * RPC の `set_model`・`set_thinking_level` はこの会話だけで、利用者の pi の既定は変えない
   */
  const options = (then: (configOptions: Fields[]) => Translated): Translated =>
    command('get_available_models', {}, (available) =>
      command('get_state', {}, (state) =>
        command('get_available_thinking_levels', {}, (levels) => {
          const name = (model: unknown): string => {
            const provider = textField(model, 'provider');
            const id = textField(model, 'id');
            return provider === '' || id === '' ? '' : `${provider}/${id}`;
          };
          const models = listField(available.data, 'models')
            .map(name)
            .filter((value) => value !== '')
            .map((value) => ({ value, name: value }));
          const depths = listField(levels.data, 'levels')
            .filter((level) => typeof level === 'string')
            .map((level) => ({ value: level, name: level }));
          return then([
            { id: 'model', category: 'model', currentValue: name(field(state.data, 'model')), options: models },
            {
              id: 'thinking',
              category: 'thought_level',
              currentValue: textField(state.data, 'thinkingLevel'),
              options: depths,
            },
          ]);
        }),
      ),
    );

  const choose = (id: unknown, params: unknown): Translated => {
    const config = textField(params, 'configId');
    const value = textField(params, 'value');
    const applied = (r: Fields): Translated =>
      r.success === true ? options((configOptions) => reply(id, { configOptions })) : fail(id, textField(r, 'error'));
    if (config === 'thinking') return command('set_thinking_level', { level: value }, applied);
    const at = value.indexOf('/');
    return config === 'model' && at > 0
      ? command('set_model', { provider: value.slice(0, at), modelId: value.slice(at + 1) }, applied)
      : fail(id, `unknown config: ${config}`);
  };

  /** 起きたか → 確認の拡張が読み込まれたか */
  const initialize = (id: unknown): Translated =>
    command('get_state', {}, (state) => {
      if (state.success !== true) return fail(id, textField(state, 'error'));
      session = textField(state.data, 'sessionId');
      const count = field(state.data, 'messageCount');
      messages = typeof count === 'number' ? count : 0;
      return command('get_commands', {}, (r) => {
        if (!listField(r.data, 'commands').some((c) => textField(c, 'name') === GATE))
          return fail(id, '確認を求める拡張を読み込めないので、pi を動かしません');
        return reply(id, { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } } });
      });
    });

  const prompt = (id: unknown, params: unknown): Translated => {
    prompting = id;
    stop = 'end_turn';
    failure = null;
    const message = listField(params, 'prompt')
      .map((b) => textField(b, 'text'))
      .join('\n\n');
    return command('prompt', { message }, (r) => {
      // 利用者の拡張が受けて、走り出さなかった
      const handled = textField(r.data, 'disposition') === 'handled';
      if (r.success === true && !handled) return nothing;
      prompting = undefined;
      return handled ? reply(id, { stopReason: 'end_turn' }) : fail(id, textField(r, 'error'));
    });
  };

  const request = (id: unknown, method: string, params: unknown): Translated => {
    if (method === 'initialize') return initialize(id);
    // 会話は起動の引数（--session-id）で決まっている
    if (method === 'session/new') return options((configOptions) => reply(id, { sessionId: session, configOptions }));
    if (method === 'session/resume')
      return textField(params, 'sessionId') === session && messages > 0
        ? options((configOptions) => reply(id, { configOptions }))
        : fail(id, '前の会話がありません');
    if (method === 'session/set_config_option') return choose(id, params);
    if (method === 'session/prompt') return prompt(id, params);
    return fail(id, `method not found: ${method}`);
  };

  /** 拡張の出した画面。こちらの確認だけを ACP の確認にし、ほか（利用者の拡張のもの）は取りやめで返す（待たせない） */
  const dialog = (record: Fields): Translated => {
    const method = textField(record, 'method');
    if (method !== 'confirm' && method !== 'select' && method !== 'input' && method !== 'editor') return nothing;
    const id = record.id;
    const title = textField(record, 'title');
    if (method !== 'confirm' || !title.startsWith(`${GATE}:`))
      return toAgent({ type: 'extension_ui_response', id, cancelled: true });
    const asked = parseJson(textField(record, 'message'));
    return toClient({
      id,
      method: 'session/request_permission',
      params: {
        sessionId: session,
        toolCall: toolCall(field(asked, 'id'), title.slice(GATE.length + 1), field(asked, 'input')),
        options: [
          { optionId: 'yes', kind: 'allow_once' },
          { optionId: 'no', kind: 'reject_once' },
        ],
      },
    });
  };

  const settled = (record: Fields): Translated => {
    if (prompting === undefined) return nothing;
    const id = prompting;
    prompting = undefined;
    if (record.aborted === true) return reply(id, { stopReason: 'cancelled' });
    return failure === null ? reply(id, { stopReason: stop }) : fail(id, failure);
  };

  return {
    outgoing(message) {
      const method = textField(message, 'method');
      const id = message.id;
      if (method === '') {
        const confirmed = textField(field(message.result, 'outcome'), 'optionId') === 'yes';
        return toAgent({ type: 'extension_ui_response', id, confirmed });
      }
      if (method === 'session/cancel') return command('abort', {}, null);
      return request(id, method, message.params);
    },
    incoming(record) {
      const type = textField(record, 'type');
      if (type === 'response') {
        const id = textField(record, 'id');
        const step = steps.get(id);
        steps.delete(id);
        return step === undefined ? nothing : step(record);
      }
      if (type === 'message_update') {
        const event = record.assistantMessageEvent;
        return textField(event, 'type') === 'text_delta'
          ? update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: textField(event, 'delta') } })
          : nothing;
      }
      // やり直して直ることがあるので、最後のものを見る
      if (type === 'message_end') {
        const said = record.message;
        if (!isFields(said) || textField(said, 'role') !== 'assistant') return nothing;
        const reason = textField(said, 'stopReason');
        failure = reason === 'error' ? textField(said, 'errorMessage') : null;
        stop = reason === 'length' ? 'max_tokens' : 'end_turn';
        return nothing;
      }
      if (type === 'tool_execution_start') {
        const call = toolCall(record.toolCallId, textField(record, 'toolName'), record.args);
        return update({ ...call, sessionUpdate: 'tool_call', status: 'in_progress' });
      }
      if (type === 'tool_execution_end')
        return update({
          sessionUpdate: 'tool_call_update',
          toolCallId: record.toolCallId,
          status: record.isError === true ? 'failed' : 'completed',
        });
      if (type === 'extension_ui_request') return dialog(record);
      return type === 'agent_settled' ? settled(record) : nothing;
    },
  };
}

/**
 * 前の会話の番号（無ければ新しい番号）で起こす。番号の会話が残っていなければ、pi がその番号で新しく始める。
 * 拡張は SYMPATHY_HOME の下に置く：一時フォルダだと、ほかの制限の中のエージェントが書き替えられる
 */
export function piBridge(privateDir: string, previous: string | null, mcp: McpServer): Bridge {
  const dir = join(privateDir, 'pi');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, 'gate.js');
  writePrivate(file, PI_EXTENSION);
  return {
    args: ['--session-id', previous ?? randomUUID(), '-e', file],
    env: { [MCP_ENV]: JSON.stringify(mcp) },
    readable: [realpathSync(dir)],
    dialect: piDialect(),
  };
}
