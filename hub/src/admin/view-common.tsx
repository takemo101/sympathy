import { ACCESS, duration, jst, party, STATE, shortTime } from '../format.ts';
import type { MessageState } from '../store-types.ts';

// 移行中だけ：古い画面（この後で消す）が、ここから読む
export { ACCESS, duration, jst, party, STATE, shortTime };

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

export const Short = ({ at }: { at: number }) => (
  <span class="nowrap" title={`${jst(at)} JST`}>
    {shortTime(at)}
  </span>
);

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
