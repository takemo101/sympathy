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
