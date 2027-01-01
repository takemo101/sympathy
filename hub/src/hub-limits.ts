// 依頼を断る理由と、依頼の連鎖・宛先の未完了の上限（docs/protocol.md）。send・画面の指示・回答の @ の受け渡しで共通。
// 確かめる順と、画面に出す言い方は、呼び出し元が持つ
import { type Address, type ErrorCode, LIMITS } from '../../shared/protocol.ts';
import type { MessageStore } from './store-messages.ts';

export type Rejection = { readonly code: ErrorCode; readonly message: string };

export const unknownPeer = (to: string): Rejection => ({
  code: 'unknown_peer',
  message: `宛先 ${to} は登録されていません。宛先の一覧で確かめてください`,
});
export const tooLarge = (what: string): Rejection => ({
  code: 'too_large',
  message: `${what}が大きすぎます（UTF-8 で ${LIMITS.body} バイトまで）`,
});
export const BUSY: Rejection = {
  code: 'busy',
  message: `宛先の未完了が ${LIMITS.pending} 件あります。処理が進んでから送ってください`,
};
export const BOX_FULL: Rejection = { code: 'busy', message: `宛先の受信箱がいっぱいです（${LIMITS.held} 件まで）` };

export type ChainProblem = 'hop_limit' | 'chain_limit';

/** `root` から始まる連鎖に、深さ `hop` の依頼を足せないなら、その理由 */
export function chainProblem(messages: MessageStore, hop: number, root: string): ChainProblem | null {
  if (hop > LIMITS.hop) return 'hop_limit';
  return messages.chainRequestCount(root) >= LIMITS.chain ? 'chain_limit' : null;
}

/** 宛先が受けられる数を超えるなら、断る理由。`later` は受信箱（F26）に置く依頼 */
export function recipientFull(messages: MessageStore, to: Address, later: boolean): Rejection | null {
  if (later) return messages.heldCount(to) >= LIMITS.held ? BOX_FULL : null;
  return messages.pendingCount(to) >= LIMITS.pending ? BUSY : null;
}
