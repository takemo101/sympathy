// 標準入出力の MCP サーバー（1 行 1 件の JSON-RPC）。道具と権限は、呼ぶ側（mcp.ts・mcp-user.ts）が決める。
// ここは一覧・呼び分け・知らない道具の断りを持つ。

import { type Fields, isFields } from '../../shared/json.ts';
import { VERSION } from './files.ts';
import { field, messageOf, parseJson, textField } from './json.ts';

function reply(id: unknown, result: unknown): void {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
}

export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: unknown;
  readonly annotations?: unknown;
  readonly run: (args: unknown) => Promise<string>;
}

export interface McpTools {
  readonly tools: readonly Tool[];
  readonly instructions: string;
}

function call(server: McpTools, name: string, args: unknown): Promise<string> {
  const tool = server.tools.find((t) => t.name === name);
  if (tool === undefined) throw new Error(`知らない道具です：${name}`);
  return tool.run(args);
}

async function handle(message: Fields, server: McpTools): Promise<void> {
  const id = message.id;
  const method = textField(message, 'method');
  // 通知と応答には返さない
  if (id === undefined || method === '') return;
  if (method === 'initialize')
    reply(id, {
      protocolVersion: textField(message.params, 'protocolVersion') || '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'sympathy', version: VERSION },
      instructions: server.instructions,
    });
  else if (method === 'ping') reply(id, {});
  else if (method === 'tools/list') {
    // `run` は載せない
    const tools = server.tools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      annotations: t.annotations,
    }));
    reply(id, { tools });
  } else if (method === 'tools/call') {
    try {
      const text = await call(server, textField(message.params, 'name'), field(message.params, 'arguments'));
      reply(id, { content: [{ type: 'text', text }] });
    } catch (e) {
      reply(id, { content: [{ type: 'text', text: messageOf(e) }], isError: true });
    }
  } else
    process.stdout.write(
      `${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } })}\n`,
    );
}

/** 標準入出力で、1 行 1 件の JSON-RPC に答える */
export function serve(server: McpTools): void {
  let rest = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      const message = parseJson(line);
      if (isFields(message)) void handle(message, server);
    }
  });
}
