// pi の中で動く拡張（TypeScript の文字列のまま書き出して読ませる）。訳し役（pi.ts）との約束は、下の 2 つの名前。
// rikai の app/src/server/acp/pi.ts を移したもの。

/** 確認の画面の題の頭と、読み込めたことを知らせる命令の名前 */
export const GATE = 'sympathy-gate';
/** 拡張に `sympathy mcp` の起こし方（McpServer の JSON）を渡す環境変数 */
export const MCP_ENV = 'SYMPATHY_PI_MCP';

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
