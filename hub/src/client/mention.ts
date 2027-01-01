// 入力中のメンションの位置と、整形した本文のメンションの印
import { BEFORE_MENTION, MENTION } from '../../../shared/mention.ts';

const TYPING = new RegExp(`${BEFORE_MENTION}@([A-Za-z0-9_/-]*)$`);

export interface Typing {
  /** `@` の位置 */
  readonly start: number;
  /** `@` より後に打った文字（小文字） */
  readonly query: string;
}

/** カーソルの直前が打ちかけのメンションなら、その位置と文字 */
export function typingMention(text: string, caret: number): Typing | null {
  const match = TYPING.exec(text.slice(0, caret));
  return match === null ? null : { start: match.index, query: (match[1] ?? '').toLowerCase() };
}

/** 整形した本文のメンションに印を付ける（コード・リンク・図の中は変えない） */
export function markMentions(root: DocumentFragment): void {
  const walker = root.ownerDocument.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  const texts: Text[] = [];
  while (walker.nextNode() !== null) {
    const node = walker.currentNode as Text;
    if (node.data.includes('@') && node.parentElement?.closest('code, pre, a, svg') == null) texts.push(node);
  }
  for (const node of texts) {
    // 後ろから分けると、手前の位置がずれない
    for (const match of [...node.data.matchAll(MENTION)].reverse()) {
      const found = node.splitText(match.index);
      found.splitText(match[0].length);
      const mark = root.ownerDocument.createElement('span');
      mark.className = 'mention';
      found.replaceWith(mark);
      mark.append(found);
    }
  }
}
