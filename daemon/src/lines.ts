// 端末とエージェントに見せる行（CLI と `sympathy mcp` で同じ形にする）。

import { field, textField } from './json.ts';

/** 改行・タブ以外の制御文字と、向きを変える文字を見える形に（他の PC から来た文字で、端末を操作させない） */
export const visible = (text: string): string =>
  text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|[\u{E0100}-\u{E01EF}]/gu, (c) => (c === '\n' || c === '\t' ? c : '\uFFFD'));

/** 宛先 1 件を 1 行に */
export function peerLine(peer: unknown): string {
  const description = visible(textField(peer, 'description')).replace(/[\n\t]/g, ' ');
  const line = `${textField(peer, 'address')}\t${textField(peer, 'agent')}\t${textField(peer, 'access')}\t${field(peer, 'online') === true ? '接続中' : '切断'}`;
  return description === '' ? line : `${line}\t${description}`;
}
