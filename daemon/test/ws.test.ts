// 自前の WebSocket クライアント：フレームの読み取りと、upgrade の応答の検査。
// 正しい相手との往復は、偽のハブ（`ws`）と実物のハブのテストで通る。

import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { acceptOf, createFrameReader, MESSAGE_MAX, openWebSocket } from '../src/ws.ts';

/** サーバーからのフレーム（マスクなし） */
function frame(opcode: number, payload: Buffer | string = '', fin = true): Buffer {
  const body = Buffer.from(payload);
  const first = (fin ? 0x80 : 0) | opcode;
  if (body.length < 126) return Buffer.concat([Buffer.from([first, body.length]), body]);
  if (body.length < 65_536) {
    const head = Buffer.from([first, 126, 0, 0]);
    head.writeUInt16BE(body.length, 2);
    return Buffer.concat([head, body]);
  }
  const head = Buffer.alloc(10);
  head[0] = first;
  head[1] = 127;
  head.writeUInt32BE(body.length, 6);
  return Buffer.concat([head, body]);
}

function reader(): { feed: (chunk: Buffer) => number; seen: string[] } {
  const seen: string[] = [];
  const feed = createFrameReader({
    onText: (text) => seen.push(`text:${text}`),
    onPing: (payload) => seen.push(`ping:${payload.toString('utf8')}`),
    onClose: (code) => seen.push(`close:${code}`),
  });
  return { feed, seen };
}

/** size バイトずつに切って渡す */
function feedIn(bytes: Buffer, size: number): { code: number; seen: string[] } {
  const { feed, seen } = reader();
  let code = 0;
  for (let at = 0; at < bytes.length && code === 0; at += size) code = feed(bytes.subarray(at, at + size));
  return { code, seen };
}

describe('frame reader', () => {
  it.each([1, 3, 4096, 1 << 20])('reads frames of every length form cut into %i byte chunks', (size) => {
    const texts = ['é', 'あ'.repeat(100), '😀'.repeat(20_000)];
    const bytes = Buffer.concat([...texts.map((t) => frame(1, t)), frame(8, Buffer.from([0x0f, 0xa1]))]);
    const { code, seen } = feedIn(size === 1 ? bytes.subarray(0, 400) : bytes, size);
    expect(code).toBe(0);
    expect(seen).toEqual(
      size === 1 ? texts.slice(0, 2).map((t) => `text:${t}`) : [...texts.map((t) => `text:${t}`), 'close:4001'],
    );
  });

  it('joins continuation frames split inside a character, with a ping in between', () => {
    const whole = Buffer.from('日本語の本文');
    const bytes = Buffer.concat([
      frame(1, whole.subarray(0, 4), false),
      frame(9, 'hi'),
      frame(0, whole.subarray(4, 5), false),
      frame(0, whole.subarray(5)),
      frame(1, 'next'),
    ]);
    expect(feedIn(bytes, 2)).toEqual({ code: 0, seen: ['ping:hi', 'text:日本語の本文', 'text:next'] });
  });

  it('refuses oversized messages from the header alone', () => {
    // 中身を 1 バイトも送らなくても断る
    for (const head of [
      [0x81, 127, 0, 0, 0, 1, 0, 0, 0, 0],
      [0x81, 127, 0, 0, 0, 0, 0xff, 0xff, 0xff, 0xff],
    ])
      expect(reader().feed(Buffer.from(head))).toBe(1009);
    // 分けて送っても、合わせて上限を超えれば断る
    const { feed } = reader();
    expect(feed(frame(1, Buffer.alloc(MESSAGE_MAX - 10), false))).toBe(0);
    expect(feed(frame(0, Buffer.alloc(11)).subarray(0, 2))).toBe(1009);
  });

  it.each([
    ['reserved bits', Buffer.from([0xc1, 0])],
    ['a masked server frame', Buffer.from([0x81, 0x80, 0, 0, 0, 0])],
    ['a continuation without a start', frame(0, 'x')],
    ['a new message inside a fragmented one', Buffer.concat([frame(1, 'a', false), frame(1, 'b')])],
    ['a fragmented control frame', frame(9, '', false)],
    ['a long control frame', frame(9, 'x'.repeat(126))],
    ['a binary frame', frame(2, 'x')],
    ['a one byte close', frame(8, 'x')],
  ])('refuses %s', (_name, bytes) => {
    const { code, seen } = feedIn(bytes, bytes.length);
    expect(code).toBe(1002);
    expect(seen).toEqual([]);
  });
});

describe('handshake', () => {
  let server: Server | null = null;
  const sockets: Socket[] = [];
  afterEach(() => {
    for (const socket of sockets.splice(0)) socket.destroy();
    server?.close();
  });

  /** 要求の Sec-WebSocket-Key を受けて、決めた応答を返すサーバーにつなぎ、起きたことを返す */
  async function talk(respond: (accept: string) => Buffer): Promise<string[]> {
    const listening = createServer((socket) => {
      sockets.push(socket);
      socket.once('data', (request) => {
        const key = /Sec-WebSocket-Key: (\S+)/.exec(String(request))?.[1] ?? '';
        socket.write(respond(acceptOf(key)));
      });
    });
    server = listening;
    await new Promise<void>((done) => listening.listen(0, '127.0.0.1', done));
    const address = listening.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    const seen: string[] = [];
    const finished = Promise.withResolvers<string[]>();
    const client = openWebSocket(`ws://127.0.0.1:${port}/v1/connect`, ['sympathy.v1', 'key.k'], null, {
      onOpen: () => seen.push('open'),
      onText: (text) => {
        seen.push(`text:${text}`);
        client.close();
        finished.resolve(seen);
      },
      onClose: (code) => {
        seen.push(`close:${code}`);
        finished.resolve(seen);
      },
    });
    return finished.promise;
  }

  const response = (status: string, headers: Record<string, string>): string =>
    `${[`HTTP/1.1 ${status}`, ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`)].join('\r\n')}\r\n\r\n`;
  const good = (accept: string): Record<string, string> => ({
    Upgrade: 'websocket',
    Connection: 'keep-alive, Upgrade',
    'Sec-WebSocket-Accept': accept,
    'Sec-WebSocket-Protocol': 'sympathy.v1',
  });

  it('opens on a valid response and reads a frame sent in the same packet', async () => {
    const seen = await talk((accept) =>
      Buffer.concat([Buffer.from(response('101 Switching Protocols', good(accept))), frame(1, 'hello')]),
    );
    expect(seen).toEqual(['open', 'text:hello']);
  });

  it.each([
    ['another status', (accept: string) => response('200 OK', good(accept))],
    ['a wrong accept value', () => response('101 Switching Protocols', good('d3Jvbmc='))],
    [
      'the key offered back as the protocol',
      (accept: string) => response('101 x', { ...good(accept), 'Sec-WebSocket-Protocol': 'key.k' }),
    ],
    [
      'an extension that was not offered',
      (accept: string) => response('101 x', { ...good(accept), 'Sec-WebSocket-Extensions': 'permessage-deflate' }),
    ],
    ['an endless header', () => `HTTP/1.1 101 x\r\nX: ${'a'.repeat(20_000)}`],
  ])('does not open on %s', async (_name, respond) => {
    expect(await talk((accept) => Buffer.from(respond(accept)))).toEqual(['close:1006']);
  });
});
