// メッセージの状態の札
import { STATE } from '../../format.ts';
import type { MessageState } from '../../store-types.ts';
import { type Tone, ToneBadge } from './common.tsx';

export const State = ({ state }: { state: MessageState }) => (
  <ToneBadge tone={STATE[state].tone as Tone}>{STATE[state].label}</ToneBadge>
);
