// 入力中のメンションの位置と、整形した本文のメンションの印
import { BEFORE_MENTION, MENTION } from '../../../../../shared/mention.ts';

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

/**
 * カーソルの直前が打ちかけの共有ファイル名（F31）なら、その位置と、当てはまる名前。
 * 名前には空白や `#` も使えるので、行の中の手前の `#` から順に当てる
 */
export function typingShared(
  text: string,
  caret: number,
  names: readonly string[],
): (Typing & { readonly found: string[] }) | null {
  const line = text.lastIndexOf('\n', caret - 1) + 1;
  for (let start = text.indexOf('#', line); start >= 0 && start < caret; start = text.indexOf('#', start + 1)) {
    const query = text.slice(start + 1, caret).toLowerCase();
    // `# 見出し` は名前ではない。名前の後に空白まで打ったら、打ち終えている
    if (/^#*\s/.test(query)) continue;
    if (/\s$/.test(query) && names.some((name) => name.toLowerCase() === query.trimEnd())) continue;
    const found = names.filter((name) => name.toLowerCase().includes(query));
    if (found.length > 0) return { start, query, found };
  }
  return null;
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
