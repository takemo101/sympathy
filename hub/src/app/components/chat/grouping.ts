// 発言のまとめ方と、見出しに使う文（画面と、画面の値を確かめるテストが使う。DOM に触れない）
import { OWNER } from '../../../../../shared/protocol.ts';
import type { ShownMessage } from '../../../hub-types.ts';
import { formatAddress } from '../../../store-types.ts';

export type Group = [ShownMessage, ...ShownMessage[]];

/**
 * 1 つの本文を複数の相手に送ったものを、1 つの発言にまとめる：
 * 画面からの同じ指示（起点が同じ持ち主の依頼）と、回答とそのメンションで届けた依頼
 */
export function grouped(messages: readonly ShownMessage[]): Group[] {
  const groups: Group[] = [];
  for (const message of messages) {
    const last = groups.at(-1);
    const same =
      last !== undefined &&
      formatAddress(message.from) === formatAddress(last[0].from) &&
      (formatAddress(message.from) === OWNER
        ? last[0].root === message.root
        : message.cause !== null && last[0].replyTo === message.cause && last[0].body === message.body);
    if (same) last.push(message);
    else groups.push([message]);
  }
  return groups;
}

/** 畳んだ発言の手がかり：記号だけの行を飛ばした最初の行 */
export const excerpt = (body: string): string =>
  (body.split('\n').find((line) => /[\p{L}\p{N}]/u.test(line) && !line.startsWith('```')) ?? '')
    .replace(/^[\s#>*-]+/, '')
    .slice(0, 80);

const WEEKDAYS = '日月火水木金土';

/** 日付の区切りの文。`date` は日本時間の `YYYY-MM-DD` */
export const dayLabel = (date: string): string => {
  const [, month = '', day = ''] = date.split('-');
  return `${Number(month)}月${Number(day)}日（${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]}）`;
};
