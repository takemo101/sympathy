import { type Access, OWNER } from '../../../shared/protocol.ts';
import type { MessageState } from '../store-types.ts';

/** 日本時間の `YYYY-MM-DD HH:MM:SS`。夏時間がないので、9 時間ずらすだけでよい */
export const jst = (at: number): string =>
  new Date(at + 9 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');

export const Time = ({ at }: { at: number }) => <span class="nowrap">{`${jst(at)} JST`}</span>;

/** いまの場所のリンクの印 */
export const ariaCurrent = (on: boolean) => (on ? 'page' : undefined);

export const Alert = ({ text }: { text: string | null | undefined }) =>
  text == null ? null : (
    <p class="alert" role="alert">
      {text}
    </p>
  );

/** オンとオフを切り替える送信ボタン。読み上げの名前は、`aria-label` か `aria-labelledby` で付ける */
export const Switch = ({
  on,
  text,
  ...name
}: {
  on: boolean;
  text: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}) => (
  <button type="submit" class="switch" role="switch" aria-checked={on ? 'true' : 'false'} {...name}>
    <span aria-hidden="true" />
    {text}
  </button>
);

/** 一覧用の短い時刻（日本時間の `MM/DD HH:MM`） */
export const shortTime = (at: number): string => jst(at).slice(5, 16).replace('-', '/');

export const Short = ({ at }: { at: number }) => (
  <span class="nowrap" title={`${jst(at)} JST`}>
    {shortTime(at)}
  </span>
);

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

/** 受信箱の依頼（`later`）は、取り出される前と後の呼び方が違う */
export const State = ({ state, later = false }: { state: MessageState; later?: boolean }) => (
  <span class={`badge ${STATE[state].tone}`}>
    {later && state !== 'done' ? (state === 'queued' ? '受信箱' : '対応中') : STATE[state].label}
  </span>
);

export const Kind = ({ kind, ok }: { kind: 'request' | 'reply'; ok: boolean }) => {
  if (kind === 'request') return <span>依頼</span>;
  return ok ? <span>返信（成功）</span> : <span class="bad">返信（失敗）</span>;
};
