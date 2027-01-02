// 入力欄の宛先（複数）の決まり。本文の `@` のメンションは、宛先に印を付ける
import { mentionsIn } from '../../../../../shared/mention.ts';

export interface Draft {
  readonly body: string;
  readonly to: readonly string[];
  /** 本文に名前を書いたが、宛先から外したもの */
  readonly excluded: readonly string[];
}

export interface Recipients {
  readonly to: readonly string[];
  /** 本文のメンションで入れた宛先 */
  readonly mentioned: readonly string[];
  /** 本文に名前を書いたが、手で外した宛先 */
  readonly excluded: readonly string[];
}

const without = (list: readonly string[], value: string): string[] => list.filter((item) => item !== value);

/** 本文のメンションを、宛先に反映する */
export function syncMentions(state: Recipients, body: string, members: readonly string[]): Recipients {
  const names = mentionsIn(body);
  let { to, mentioned, excluded } = state;
  for (const address of members) {
    if (names.has(address)) {
      if (to.includes(address) || excluded.includes(address)) continue;
      to = [...to, address];
      mentioned = [...mentioned, address];
      continue;
    }
    excluded = without(excluded, address);
    if (!mentioned.includes(address)) continue;
    mentioned = without(mentioned, address);
    to = without(to, address);
  }
  return { to, mentioned, excluded };
}

/** 手で宛先を付け外しする */
export function toggleRecipient(state: Recipients, address: string, on: boolean, body: string): Recipients {
  const mentioned = without(state.mentioned, address);
  const excluded = without(state.excluded, address);
  if (on) return { to: [...without(state.to, address), address], mentioned, excluded };
  if (mentionsIn(body).has(address)) excluded.push(address);
  return { to: without(state.to, address), mentioned, excluded };
}

export function restoreRecipients(draft: Draft, members: readonly string[]): Recipients {
  const to = members.filter((address) => draft.to.includes(address));
  const mentioned = [...mentionsIn(draft.body)].filter((address) => to.includes(address));
  return { to, mentioned, excluded: [...draft.excluded] };
}
