import { type Access, OWNER } from '../../shared/protocol.ts';
import type { MessageState } from './store-types.ts';

// 画面（サーバー）とブラウザの両方で使う表記

export function formatSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1e6) return `${(bytes / 1e3).toFixed(1)} KB`;
  if (bytes < 1e9) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${(bytes / 1e9).toFixed(2)} GB`;
}

/** 処理中の経過時間（`分:秒`） */
export const clock = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** 端末の接続の状態。`unregistered` は、登録から消えた参加者 */
export const LINK = {
  online: { label: '接続中', tone: 'ok' },
  stale: { label: '応答なし', tone: 'bad' },
  offline: { label: '切断', tone: 'off' },
  unregistered: { label: '未登録', tone: 'off' },
} as const;

/** 日本時間の `YYYY-MM-DD HH:MM:SS`。夏時間がないので、9 時間ずらすだけでよい */
export const jst = (at: number): string =>
  new Date(at + 9 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');

/** 一覧用の短い時刻（日本時間の `MM/DD HH:MM`） */
export const shortTime = (at: number): string => jst(at).slice(5, 16).replace('-', '/');

/** 画面からの依頼の送り主は、内部の名前（`@owner`）で出さない */
export const party = (address: string): string => (address === OWNER ? '画面' : address);

/** 常駐の時計とハブの時計がずれても、負の値は出さない */
export function duration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} 秒`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
  return `${Math.floor(seconds / 3600)} 時間 ${Math.floor((seconds % 3600) / 60)} 分`;
}

/** プロジェクトの権限の呼び方 */
export const ACCESS: Record<Access, string> = { write: '読み書き', read: '読み取り' };

export const STATE: Record<MessageState, { label: string; tone: string }> = {
  queued: { label: '待機中', tone: 'warn' },
  running: { label: '処理中', tone: 'warn' },
  done: { label: '完了', tone: 'off' },
};
