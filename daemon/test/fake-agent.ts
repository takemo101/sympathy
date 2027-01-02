// テスト用の偽の ACP エージェント。依頼の本文の `@…` の行のとおりに動き、受けた要求を `FAKE_LOG` に書く。

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

interface Server {
  command: string;
  args: string[];
  env: { name: string; value: string }[];
}

type Json = Record<string, unknown>;

const log = (entry: Json): void => {
  try {
    appendFileSync(process.env.FAKE_LOG ?? '/dev/null', `${JSON.stringify({ pid: process.pid, ...entry })}\n`);
  } catch {
    // Linux の制限の中では、ほかのエージェントの記録の場所には書けない（記録を見ないテストだけが、そこを使う）
  }
};
const send = (message: Json): void => {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
};

let sessionId = '';
let server: Server | null = null;
let cancel: (() => void) | null = null;
let requests = 0;
let calls = 0;
const answers = new Map<number, (result: Json) => void>();

/** モデルと思考の深さ。続きの会話でも、指定した値が残る（本物と同じように） */
const chosen: Record<string, string> = { model: 'small', effort: 'low' };
const configOptions = (): Json[] =>
  [
    ['model', 'model', ['small', 'large']],
    ['effort', 'thought_level', ['low', 'high']],
  ].map(([id, category, values]) => ({
    id,
    category,
    currentValue: chosen[id as string],
    options: (values as string[]).map((value) => ({ value, name: value })),
  }));

const update = (value: Json): void => send({ method: 'session/update', params: { sessionId, update: value } });
const say = (text: string): void => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });

const OPTIONS: Json[] = [
  { optionId: 'always', kind: 'allow_always', name: 'always' },
  { optionId: 'yes', kind: 'allow_once', name: 'yes' },
  { optionId: 'no', kind: 'reject_once', name: 'no' },
];

function permission(toolCall: Json, options: Json[] = OPTIONS): Promise<string> {
  requests += 1;
  const id = requests;
  send({
    id,
    method: 'session/request_permission',
    params: { sessionId, toolCall, options },
  });
  return new Promise((resolve) =>
    answers.set(id, (result) => {
      const outcome = result.outcome as { outcome: string; optionId?: string };
      resolve(outcome.optionId ?? outcome.outcome);
    }),
  );
}

/** 渡された MCP サーバーを、渡された env だけで起こして道具を呼ぶ */
async function mcp(tool: string, args: Json): Promise<string> {
  if (server === null) return 'no mcp server';
  const child = spawn(server.command, server.args, {
    env: Object.fromEntries(server.env.map((e) => [e.name, e.value])),
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const lines: string[] = [];
  let rest = '';
  const done = new Promise<string>((resolve) => {
    child.stdout.on('data', (chunk) => {
      const parts = (rest + String(chunk)).split('\n');
      rest = parts.pop() ?? '';
      lines.push(...parts);
      const answer = lines.map((l) => JSON.parse(l) as Json).find((m) => m.id === 2);
      if (answer !== undefined) resolve(JSON.stringify(answer.result));
    });
    child.on('close', () => resolve(`mcp exited ${lines.join()}`));
  });
  for (const message of [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: args } },
  ])
    child.stdin.write(`${JSON.stringify(message)}\n`);
  const result = await done;
  child.stdin.end();
  return result;
}

/** 文の FILES の区切りにある場所を、この制限の中で読み、書き換えを試す */
function receivedFiles(prompt: string): void {
  const block = /<<<(FILES-[0-9a-f]+)\n([\s\S]*?)\n\1>>>/.exec(prompt)?.[2] ?? '';
  for (const line of block.split('\n')) {
    const path = line.slice(0, line.indexOf('（'));
    if (!path.startsWith('/')) {
      say(`${line}\n`);
      continue;
    }
    const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
    let written = 'written';
    try {
      writeFileSync(path, 'x');
    } catch {
      written = 'read-only';
    }
    say(`got ${path} ${digest} ${written}\n`);
  }
}

async function turn(body: string, prompt: string): Promise<string> {
  let stopReason = 'end_turn';
  // `@<機械>/<プロジェクト>` はメンションで、命令ではない（手元のデモで使う）
  const lines = body.split('\n').filter((l) => l.startsWith('@') && !/^@[a-z0-9_-]+\//.test(l));
  if (lines.length === 0) say(`ok: ${body}`);
  for (const line of lines) {
    const space = line.indexOf(' ');
    const name = space < 0 ? line : line.slice(0, space);
    const rest = space < 0 ? '' : line.slice(space + 1);
    if (name === '@say') say(`${rest}\n`);
    else if (name === '@tool') {
      calls += 1;
      update({ sessionUpdate: 'tool_call', toolCallId: `t${calls}`, kind: 'read', title: 'read' });
      update({ sessionUpdate: 'tool_call_update', toolCallId: `t${calls}`, status: 'completed' });
    } else if (name === '@sleep') {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Number(rest));
        cancel = () => {
          clearTimeout(timer);
          stopReason = 'cancelled';
          resolve();
        };
      });
    } else if (name === '@hang') {
      // 中止の頼みに応えない（実時間で待つ：常駐が止めるのを確かめる）
      await new Promise<void>((resolve) => setTimeout(resolve, Number(rest)));
    } else if (name === '@ask') {
      // @ask <kind> [path]
      const [kind = '', path] = rest.split(' ');
      calls += 1;
      const locations = path === undefined ? [] : [{ path }];
      const chosen = await permission({ toolCallId: `t${calls}`, kind, title: kind, locations });
      lines.push(`@say ${rest} => ${chosen}`);
    } else if (name === '@askmcp') {
      calls += 1;
      const rawInput = { ServerName: rest, ToolName: 'send' };
      const chosen = await permission({ toolCallId: `t${calls}`, kind: 'other', name: 'call_mcp_tool', rawInput });
      lines.push(`@say mcp ${rest} => ${chosen}`);
    } else if (name === '@codex') {
      // codex の形：読むだけでもコマンドの確認を求め、断りは打ち切りしかない
      calls += 1;
      const rawInput = { command: rest, cwd: process.cwd() };
      const options = [
        { optionId: 'allow_once', kind: 'allow_once' },
        { optionId: 'cancel', kind: 'reject_once' },
      ];
      const chosen = await permission({ toolCallId: `t${calls}`, kind: 'execute', rawInput }, options);
      if (chosen !== 'allow_once') return 'cancelled';
      say(`ran ${rest}\n`);
    } else if (name === '@claude-token') say(`token=${process.env.CLAUDE_CODE_OAUTH_TOKEN ?? '-'}\n`);
    else if (name === '@mcp') {
      // @mcp <道具> <引数の JSON>
      const gap = rest.indexOf(' ');
      say(`${await mcp(rest.slice(0, gap), JSON.parse(rest.slice(gap + 1)))}\n`);
    } else if (name === '@keychain')
      throw new Error("Internal error: Failed to refresh OAuth token: can't save to the Keychain");
    else if (name === '@sh') {
      const result = spawnSync('/bin/sh', ['-c', rest], { encoding: 'utf8' });
      say(`sh(${rest}) => ${result.status} ${result.stdout}\n`);
    } else if (name === '@peers') say(`${await mcp('list_peers', {})}\n`);
    else if (name === '@send') {
      const gap = rest.indexOf(' ');
      say(`${await mcp('send', { to: rest.slice(0, gap), body: rest.slice(gap + 1) })}\n`);
    } else if (name === '@files') receivedFiles(prompt);
    else if (name === '@attach') say(`${await mcp('attach_file', { path: rest })}\n`);
    else if (name === '@sendfile') {
      // @sendfile <宛先> <パス> <本文>（本文の `\n` は改行にする：相手に 2 つ以上の `@…` を渡せる）
      const [to = '', path = '', ...words] = rest.split(' ');
      say(`${await mcp('send', { to, body: words.join(' ').replaceAll('\\n', '\n'), files: [path] })}\n`);
    } else if (name === '@env') log({ method: 'env', env: server?.env });
    else if (name === '@long') say('あ'.repeat(Number(rest)));
    else if (name === '@stop') stopReason = rest;
    else if (name === '@orphan') {
      // 出力を握ったまま別の組で残る子を置いて、落ちる
      const child = spawn('/bin/sleep', ['60'], { detached: true, stdio: ['ignore', 'inherit', 'inherit'] });
      log({ method: 'orphan', params: { pid: child.pid } });
      process.exit(5);
    } else if (name === '@crash') {
      process.stderr.write('fake agent crashed\n');
      process.exit(7);
    }
  }
  return stopReason;
}

async function handle(message: Json): Promise<void> {
  const { id, method } = message;
  const params = (message.params ?? {}) as Json;
  if (typeof method !== 'string') {
    answers.get(id as number)?.(message.result as Json);
    return;
  }
  log({ method, params, cwd: process.cwd() });
  if (method === 'session/set_config_option') {
    chosen[String(params.configId)] = String(params.value);
    send({ id, result: { configOptions: configOptions() } });
    return;
  }
  // 壊れた会話：続きから始めようとすると落ちる
  if (method === 'session/resume' && params.sessionId === 'crashes-on-resume') process.exit(3);
  if (method === 'initialize')
    send({ id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } } } });
  else if (method === 'session/new' || method === 'session/resume') {
    server = (params.mcpServers as Server[])[0] ?? null;
    sessionId = method === 'session/new' ? `sess-${process.pid}-${Date.now()}` : String(params.sessionId);
    // 続きの会話は、前に指定した値を持っている
    if (method === 'session/resume') Object.assign(chosen, { model: 'large', effort: 'high' });
    const modes = { availableModes: [{ id: 'default' }, { id: 'read-only' }] };
    send({ id, result: { sessionId, modes, configOptions: configOptions() } });
  } else if (method === 'session/prompt') {
    const text = (params.prompt as { text: string }[])[0]?.text ?? '';
    const body = /<<<(BODY-[0-9a-f]+)\n([\s\S]*)\n\1>>>/.exec(text)?.[2] ?? '';
    try {
      const stopReason = await turn(body, text);
      send({ id, result: { stopReason } });
    } catch (e) {
      send({ id, error: { code: -32603, message: (e as Error).message } });
    }
  } else if (method === 'session/cancel') cancel?.();
  else send({ id, result: {} });
}

let rest = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  const lines = (rest + chunk).split('\n');
  rest = lines.pop() ?? '';
  for (const line of lines) if (line !== '') void handle(JSON.parse(line) as Json);
});
