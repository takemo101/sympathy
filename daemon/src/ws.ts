// ハブに話すための最小の WebSocket クライアント（RFC 6455。text だけ、拡張なし）。
// 自分で持つ理由：scriptc 0.6.0 の `WebSocket` は upgrade の GET に `Transfer-Encoding: chunked` を付け、
// workerd がそのあとのフレームを読み違えて切る。
// 証明書の検証（信頼と名前の一致）は node:tls の既定に任せる（scriptc のバイナリでも拒むことを確かめてある）。

import { createHash, randomBytes } from 'node:crypto';
import { connect as connectTcp, isIP, type Socket } from 'node:net';
import { connect as connectTls } from 'node:tls';
import { LIMITS } from '../../shared/protocol.ts';
import type { ServiceToken } from './config.ts';

const ACCEPT_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
/** 上限の文字数のフレームが、UTF-8 で取りうるバイト数 */
export const MESSAGE_MAX = LIMITS.frame * 3;
const HEADER_MAX = 16 * 1024;
const CONNECT_MS = 30_000;
/** close を送ったあと、相手が閉じなければ壊すまで */
const CLOSE_MS = 1000;

const CONTINUATION = 0;
const TEXT = 1;
const CLOSE = 8;
const PING = 9;
const PONG = 10;

export interface FrameHandlers {
  readonly onText: (text: string) => void;
  readonly onPing: (payload: Buffer) => void;
  readonly onClose: (code: number) => void;
}

/**
 * サーバーから届くバイトを、区切れ方によらずメッセージにする。
 * 返り値は 0（続けてよい）か、規約違反で閉じるコード（1002・1009）
 */
export function createFrameReader(handlers: FrameHandlers): (chunk: Buffer) => number {
  let pending: Buffer = Buffer.alloc(0);
  /** 分かれて届くメッセージの、ここまでの中身（文字の途中で分かれるので、集めてからデコードする） */
  let parts: Buffer[] = [];
  let size = 0;
  let closed = false;

  return (chunk) => {
    pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
    while (!closed && pending.length >= 2) {
      const first = pending[0] ?? 0;
      const second = pending[1] ?? 0;
      // 拡張（RSV）は頼んでいない。サーバーのフレームはマスクされない
      if ((first & 0x70) !== 0 || (second & 0x80) !== 0) return 1002;
      const fin = (first & 0x80) !== 0;
      const opcode = first & 0x0f;
      let length = second & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (pending.length < 4) return 0;
        length = pending.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (pending.length < 10) return 0;
        if (pending.readUInt32BE(2) !== 0) return 1009;
        length = pending.readUInt32BE(6);
        offset = 10;
      }
      // 長さは、中身を待つ前に断る
      if (opcode >= CLOSE) {
        if (!fin || length > 125) return 1002;
      } else if (size + length > MESSAGE_MAX) return 1009;
      if (pending.length < offset + length) return 0;
      const payload = pending.subarray(offset, offset + length);
      pending = pending.subarray(offset + length);

      if (opcode === CLOSE) {
        if (length === 1) return 1002;
        closed = true;
        handlers.onClose(length === 0 ? 1005 : payload.readUInt16BE(0));
      } else if (opcode === PING) handlers.onPing(payload);
      else if (opcode === TEXT || opcode === CONTINUATION) {
        // 始まりは text、続きは continuation
        if ((opcode === TEXT) !== (parts.length === 0)) return 1002;
        parts.push(payload);
        size += length;
        if (fin) {
          const whole = parts.length === 1 ? payload : Buffer.concat(parts);
          parts = [];
          size = 0;
          handlers.onText(whole.toString('utf8'));
        }
      } else if (opcode !== PONG) return 1002;
    }
    return 0;
  };
}

/** クライアントからのフレーム（分割しない・マスクする） */
function encodeFrame(opcode: number, payload: Buffer): Buffer {
  const length = payload.length;
  const lengthBytes = length < 126 ? 0 : length < 65_536 ? 2 : 8;
  const start = 2 + lengthBytes;
  const frame = Buffer.alloc(start + 4 + length);
  frame[0] = 0x80 | opcode;
  if (lengthBytes === 0) frame[1] = 0x80 | length;
  else if (lengthBytes === 2) {
    frame[1] = 0x80 | 126;
    frame.writeUInt16BE(length, 2);
  } else {
    frame[1] = 0x80 | 127;
    // 上位 4 バイトは 0 のまま
    frame.writeUInt32BE(length, 6);
  }
  const mask = randomBytes(4);
  for (let i = 0; i < 4; i += 1) frame[start + i] = mask[i] ?? 0;
  for (let i = 0; i < length; i += 1) frame[start + 4 + i] = (payload[i] ?? 0) ^ (mask[i & 3] ?? 0);
  return frame;
}

export const acceptOf = (key: string): string => createHash('sha1').update(`${key}${ACCEPT_GUID}`).digest('base64');

/** upgrade の応答を確かめる。よければ空、だめなら理由 */
function checkResponse(head: string, key: string, protocol: string): string {
  const lines = head.split('\r\n');
  const status = lines[0] ?? '';
  if (!/^HTTP\/1\.1 101(?: |$)/.test(status)) return status.slice(0, 100);
  const headers = new Map<string, string>();
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':');
    if (colon > 0) headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
  }
  if ((headers.get('upgrade') ?? '').toLowerCase() !== 'websocket') return 'Upgrade の応答が違います';
  const connection = (headers.get('connection') ?? '').toLowerCase().split(',');
  if (!connection.some((token) => token.trim() === 'upgrade')) return 'Connection の応答が違います';
  if (headers.get('sec-websocket-accept') !== acceptOf(key)) return 'Sec-WebSocket-Accept が違います';
  if (headers.get('sec-websocket-protocol') !== protocol) return 'サブプロトコルが違います';
  if (headers.has('sec-websocket-extensions')) return '頼んでいない拡張があります';
  return '';
}

export interface WebSocketHandlers {
  readonly onOpen: () => void;
  readonly onText: (text: string) => void;
  /** こちらから `close` していないときに、1 回だけ。code は相手の close の値（なければ 1006） */
  readonly onClose: (code: number, reason: string) => void;
}

export interface WebSocketClient {
  /** 開いていなければ false */
  send(text: string): boolean;
  close(): void;
}

/** protocols の 1 つ目を、相手が選ぶこと */
export function openWebSocket(
  url: string,
  protocols: readonly string[],
  access: ServiceToken | null,
  handlers: WebSocketHandlers,
): WebSocketClient {
  const target = new URL(url);
  const secure = target.protocol === 'wss:';
  const host = target.hostname.replace(/^\[|\]$/g, '');
  const port = target.port === '' ? (secure ? 443 : 80) : Number(target.port);
  const key = randomBytes(16).toString('base64');
  let head: Buffer = Buffer.alloc(0);
  let open = false;
  let done = false;

  let socket: Socket;
  if (!secure) socket = connectTcp({ host, port });
  // IP アドレスは SNI に入れられない（証明書の IP と照らし合わせる）
  else if (isIP(host) !== 0) socket = connectTls({ host, port, rejectUnauthorized: true });
  else socket = connectTls({ host, port, servername: host, rejectUnauthorized: true });

  const write = (opcode: number, payload: Buffer): void => {
    if (!socket.destroyed) socket.write(encodeFrame(opcode, payload));
  };
  /** 開いていれば close を送ってから、接続を片付ける */
  const shut = (code: number): void => {
    done = true;
    clearTimeout(limit);
    if (!open) {
      socket.destroy();
      return;
    }
    const payload = Buffer.alloc(2);
    // 1005・1006 は、送ってはいけない値
    payload.writeUInt16BE(code === 1005 || code === 1006 ? 1000 : code, 0);
    write(CLOSE, payload);
    socket.end();
    setTimeout(() => socket.destroy(), CLOSE_MS).unref();
  };
  const fail = (code: number, reason: string): void => {
    if (done) return;
    shut(code);
    handlers.onClose(code, reason);
  };
  const limit = setTimeout(() => fail(1006, '接続の時間切れ'), CONNECT_MS);

  const read = createFrameReader({
    onText: (text) => {
      if (!done) handlers.onText(text);
    },
    onPing: (payload) => {
      if (!done) write(PONG, payload);
    },
    onClose: (code) => fail(code, ''),
  });
  const feed = (chunk: Buffer): void => {
    const violation = read(chunk);
    if (violation !== 0) fail(violation, '読めないフレーム');
  };

  const upgrade = (): void => {
    socket.write(
      [
        `GET ${target.pathname}${target.search} HTTP/1.1`,
        `Host: ${target.host}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${key}`,
        'Sec-WebSocket-Version: 13',
        `Sec-WebSocket-Protocol: ${protocols.join(', ')}`,
        ...(access === null ? [] : [`CF-Access-Client-Id: ${access.id}`, `CF-Access-Client-Secret: ${access.secret}`]),
        '',
        '',
      ].join('\r\n'),
    );
  };
  // TLS では、証明書を確かめ終わってから送る（scriptc はイベント名を文字で書く必要がある）
  if (secure) socket.on('secureConnect', upgrade);
  else socket.on('connect', upgrade);
  socket.on('data', (chunk: Buffer) => {
    if (done) return;
    if (open) {
      feed(chunk);
      return;
    }
    head = Buffer.concat([head, chunk]);
    const end = head.indexOf('\r\n\r\n');
    if (end > HEADER_MAX || (end < 0 && head.length > HEADER_MAX)) {
      fail(1006, '応答のヘッダーが長すぎます');
      return;
    }
    if (end < 0) return;
    const problem = checkResponse(head.subarray(0, end).toString('utf8'), key, protocols[0] ?? '');
    if (problem !== '') {
      fail(1006, problem);
      return;
    }
    open = true;
    clearTimeout(limit);
    const rest = head.subarray(end + 4);
    handlers.onOpen();
    if (rest.length > 0 && !done) feed(rest);
  });
  // 理由は残して、後始末は close で
  let trouble = '';
  socket.on('error', (e) => {
    trouble = (e as NodeJS.ErrnoException).code ?? e.message;
  });
  socket.on('close', () => fail(1006, trouble));

  return {
    send(text) {
      if (!open || done || socket.destroyed) return false;
      write(TEXT, Buffer.from(text, 'utf8'));
      return true;
    },
    close() {
      if (!done) shut(1000);
    },
  };
}
