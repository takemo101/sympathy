// エージェントに渡す道具（F8・ADR-0006）：標準入出力の MCP サーバー。UNIX ソケットで常駐に取り次ぐだけで、
// config.json は読まない（制限の中では読めない）。

import { LIMITS } from '../../shared/protocol.ts';
import { VERSION } from './files.ts';
import { FILE_MS } from './hub.ts';
import { ipcRequest } from './ipc.ts';
import { type Fields, field, isFields, listField, messageOf, parseJson, textField } from './json.ts';
import { peerLine } from './lines.ts';

const CALL_MS = 60_000;

const TOOLS: unknown = [
  {
    name: 'list_peers',
    description:
      'sympathy の宛先（別の端末のプロジェクト）の一覧。宛先・エージェント・アクセス・接続中か・役割の説明を返す。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'send',
    description:
      '別の端末のエージェントに依頼を送る。依頼先は list_peers の役割を見て選ぶ。返信はあとで新しいターンとして届くので、待たずにこのターンを終えてよい。',
    inputSchema: {
      type: 'object',
      properties: {
        to: { type: 'string', description: '宛先（<機械>/<プロジェクト>。list_peers の値）' },
        body: {
          type: 'string',
          description: '依頼の本文（相手はこの会話を知らないので、必要な前提も書く。16KB まで）',
        },
        files: {
          type: 'array',
          items: { type: 'string' },
          maxItems: LIMITS.files,
          description:
            '依頼に添えるファイル（このプロジェクトの中のパス。1 つ 90MB まで）。相手の PC に取り寄せられる。コードは git で渡す',
        },
      },
      required: ['to', 'body'],
      additionalProperties: false,
    },
  },
  {
    name: 'attach_file',
    description:
      'いま処理しているメッセージへの回答に、このプロジェクトの中のファイルを添える（映像・画像・音声・文書などを渡すとき。5 個まで、1 つ 90MB まで）。回答の文はいつもどおり書く。',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: '添えるファイル（このプロジェクトの中のパス）' } },
      required: ['path'],
      additionalProperties: false,
    },
  },
];

/** 常駐に頼み、断られたら理由を投げる。`files` は運ぶファイルの数（そのぶん長く待つ） */
async function ask(method: string, path: string, body: Fields, files: number): Promise<unknown> {
  const response = await ipcRequest(
    process.env.SYMPATHY_SOCKET ?? '',
    { method, path, token: process.env.SYMPATHY_TOKEN ?? '', body },
    CALL_MS + Math.min(files, LIMITS.files) * FILE_MS,
  );
  if (response.status !== 200) throw new Error(textField(response.body, 'error') || '常駐が断りました');
  return response.body;
}

async function callDaemon(name: string, args: unknown): Promise<string> {
  if (name === 'send') {
    const files = field(args, 'files');
    const sent = await ask(
      'POST',
      '/agent/send',
      { to: textField(args, 'to'), body: textField(args, 'body'), files },
      listField(args, 'files').length,
    );
    return `送りました（id: ${textField(sent, 'id')}）。返信は、届いたら新しいターンになります。`;
  }
  if (name === 'attach_file') {
    await ask('POST', '/agent/attach', { path: textField(args, 'path') }, 1);
    return '回答に添えました';
  }
  if (name !== 'list_peers') throw new Error(`知らない道具です：${name}`);
  const lines = listField(await ask('GET', '/agent/peers', {}, 0), 'peers').map(peerLine);
  return lines.length === 0 ? '宛先はありません' : lines.join('\n');
}

function reply(id: unknown, result: unknown): void {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
}

async function handle(message: Fields): Promise<void> {
  const id = message.id;
  const method = textField(message, 'method');
  // 通知と応答には返さない
  if (id === undefined || method === '') return;
  if (method === 'initialize')
    reply(id, {
      protocolVersion: textField(message.params, 'protocolVersion') || '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'sympathy', version: VERSION },
    });
  else if (method === 'ping') reply(id, {});
  else if (method === 'tools/list') reply(id, { tools: TOOLS });
  else if (method === 'tools/call') {
    try {
      const text = await callDaemon(textField(message.params, 'name'), field(message.params, 'arguments'));
      reply(id, { content: [{ type: 'text', text }] });
    } catch (e) {
      reply(id, { content: [{ type: 'text', text: messageOf(e) }], isError: true });
    }
  } else
    process.stdout.write(
      `${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } })}\n`,
    );
}

export function runMcp(): void {
  let rest = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      const message = parseJson(line);
      if (isFields(message)) void handle(message);
    }
  });
}
