// テスト用の偽の `pi --mode rpc`。`-e` の拡張を本物のまま読み込み、pi の拡張の口（道具の追加・tool_call・確認の画面）を最小限で持つ。
// 依頼の本文の `@read <path>`・`@write <path>`・`@peers` の行のとおりに道具を使う。`--broken` は、拡張を読み込めなかった pi。

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

type Json = Record<string, unknown>;

interface Tool {
  name: string;
  execute: (id: string, args: Json) => Promise<{ content: { text: string }[] }>;
}
type Hook = (
  event: { toolName: string; toolCallId: string; input: Json },
  ctx: { ui: { confirm: (title: string, message: string) => Promise<boolean> } },
) => Promise<{ block?: boolean } | undefined>;

const send = (record: Json): void => {
  process.stdout.write(`${JSON.stringify(record)}\n`);
};

const hooks: Hook[] = [];
const tools = new Map<string, Tool>();
const commands: string[] = [];
const answers = new Map<string, (confirmed: boolean) => void>();
let asked = 0;

const ui = {
  confirm(title: string, message: string): Promise<boolean> {
    asked += 1;
    const id = `ui${asked}`;
    const { promise, resolve } = Promise.withResolvers<boolean>();
    answers.set(id, resolve);
    send({ type: 'extension_ui_request', id, method: 'confirm', title, message });
    return promise;
  },
};

const args = process.argv.slice(2);
const extension = args[args.indexOf('-e') + 1] ?? '';
if (!args.includes('--broken')) {
  // 静的には読めない：常駐が起こすたびに書く拡張（SYMPATHY_HOME の下）を読み込む
  const source = readFileSync(extension, 'utf8');
  const loaded = (await import(`data:text/javascript,${encodeURIComponent(source)}`)) as {
    default: (pi: unknown) => Promise<void>;
  };
  await loaded.default({
    on: (_event: string, hook: Hook) => hooks.push(hook),
    registerTool: (tool: Tool) => tools.set(tool.name, tool),
    registerCommand: (name: string) => commands.push(name),
  });
}

/** tool_call の確認を通して、道具を使う */
async function use(toolName: string, input: Json, run: () => Promise<string>): Promise<string> {
  const toolCallId = `${toolName}-${++asked}`;
  send({ type: 'tool_execution_start', toolCallId, toolName, args: input });
  let blocked = false;
  for (const hook of hooks) blocked ||= (await hook({ toolName, toolCallId, input }, { ui }))?.block === true;
  const result = blocked ? 'blocked' : await run();
  send({ type: 'tool_execution_end', toolCallId, isError: blocked });
  return result;
}

async function turn(body: string): Promise<void> {
  const said: string[] = [];
  for (const line of body.split('\n')) {
    const [name = '', file = ''] = line.split(' ');
    if (name === '@read')
      said.push(`read ${file}: ${await use('read', { path: file }, async () => readFileSync(file, 'utf8').trim())}`);
    else if (name === '@write')
      said.push(
        `write ${file}: ${await use('write', { path: file }, async () => {
          writeFileSync(file, 'x');
          return 'written';
        })}`,
      );
    else if (name === '@peers') {
      const tool = tools.get('sympathy_list_peers');
      const peers = await use('sympathy_list_peers', {}, async () =>
        tool === undefined ? 'no tool' : (await tool.execute('p', {})).content.map((c) => c.text).join('\n'),
      );
      said.push(`peers: ${peers}`);
    }
  }
  send({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: said.join('\n') } });
  send({ type: 'agent_settled' });
}

let current = { provider: 'a', id: 'small' };
let thinking = 'low';

const log = (entry: string): void => {
  try {
    appendFileSync(process.env.FAKE_LOG ?? '/dev/null', `${entry}\n`);
  } catch {
    // Linux の制限の中では、agy の記録の場所（テストの記録）には書けない
  }
};

function handle(record: Json): void {
  const { type, id } = record;
  const respond = (data: Json): void => send({ type: 'response', id, success: true, data });
  if (type === 'extension_ui_response') answers.get(String(id))?.(record.confirmed === true);
  else if (type === 'get_state')
    respond({ sessionId: 'pi-session', messageCount: 0, model: current, thinkingLevel: thinking });
  else if (type === 'get_available_models')
    respond({
      models: [
        { provider: 'a', id: 'small' },
        { provider: 'a', id: 'vendor/large' },
      ],
    });
  else if (type === 'get_available_thinking_levels')
    respond({ levels: current.id === 'small' ? ['off', 'low'] : ['low', 'high'] });
  else if (type === 'set_model' || type === 'set_thinking_level') {
    if (type === 'set_model') current = { provider: String(record.provider), id: String(record.modelId) };
    else thinking = String(record.level);
    const entry = JSON.stringify({ pid: process.pid, method: type, params: record });
    log(entry);
    respond({});
  } else if (type === 'get_commands') respond({ commands: commands.map((name) => ({ name })) });
  else if (type === 'prompt') {
    const entry = JSON.stringify({ pid: process.pid, method: 'pi-prompt' });
    log(entry);
    respond({ disposition: 'started' });
    const body = /<<<(BODY-[0-9a-f]+)\n([\s\S]*)\n\1>>>/.exec(String(record.message))?.[2] ?? '';
    void turn(body);
  } else respond({});
}

let rest = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  const lines = (rest + chunk).split('\n');
  rest = lines.pop() ?? '';
  for (const line of lines) if (line !== '') handle(JSON.parse(line) as Json);
});
process.stdin.on('end', () => process.exit(0));
