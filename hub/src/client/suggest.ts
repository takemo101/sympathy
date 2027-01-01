// 打ちかけの `@`（宛先）と `#`（共有ファイル）の候補と、そのキー操作
import { LINK } from '../format.ts';
import { el } from './dom.ts';
import { typingMention, typingShared } from './mention.ts';
import { sharedFiles } from './shared-chips.ts';

export interface Member {
  readonly address: string;
  readonly state: string;
  readonly role: string;
}

const STATE_LABEL: Record<string, string> = {
  ...Object.fromEntries(Object.entries(LINK).map(([state, { label }]) => [state, label])),
  busy: '処理中',
};

interface Candidate {
  /** 本文に入れる文字（`@宛先` か `#名前`） */
  readonly text: string;
  /** 候補の行の中身 */
  readonly parts: () => HTMLElement[];
}

/** 打ちかけの `@` か `#` の位置と、その候補 */
interface Suggestion {
  readonly start: number;
  readonly found: Candidate[];
}

/** 返すのは、本文が変わったときに候補を出し直す関数。`picked` には、入れた文字を知らせる */
export function suggestions(
  body: HTMLTextAreaElement,
  list: HTMLElement,
  members: () => Member[],
  picked: (text: string) => void,
): () => void {
  let shown: Candidate[] = [];
  let active = 0;

  const close = () => {
    list.hidden = true;
    shown = [];
    body.setAttribute('aria-expanded', 'false');
    body.removeAttribute('aria-activedescendant');
  };

  const highlight = () => {
    for (const [i, option] of [...list.children].entries()) {
      option.setAttribute('aria-selected', String(i === active));
      if (i === active) option.scrollIntoView({ block: 'nearest' });
    }
    body.setAttribute('aria-activedescendant', `mention-${active}`);
  };

  const memberCandidate = (member: Member): Candidate => ({
    text: `@${member.address}`,
    parts: () => [
      el('span', `dot state-${member.state}`),
      el('b', '', member.address),
      el('small', '', STATE_LABEL[member.state] ?? member.state),
      el('span', 'role', member.role),
    ],
  });

  const suggestion = (): Suggestion | null => {
    const caret = body.selectionStart;
    const mention = typingMention(body.value, caret);
    if (mention !== null) {
      const found = members().filter((m) => m.address.includes(mention.query));
      // 打ち終えた名前だけが残ったら、候補はいらない
      if (found.length === 0 || (found.length === 1 && found[0]?.address === mention.query)) return null;
      return { start: mention.start, found: found.map(memberCandidate) };
    }
    const files = sharedFiles();
    const typing = typingShared(
      body.value,
      caret,
      files.map((f) => f.name),
    );
    if (typing === null || (typing.found.length === 1 && typing.found[0]?.toLowerCase() === typing.query)) return null;
    const matched = new Set(typing.found);
    return {
      start: typing.start,
      found: files
        .filter((f) => matched.has(f.name))
        .map((f) => ({
          text: `#${f.name}`,
          parts: () => [el('b', '', f.name), el('small', '', `版 ${f.version}`), el('span', 'role', f.size)],
        })),
    };
  };

  const pick = (candidate: Candidate) => {
    const typing = suggestion();
    if (typing === null) return close();
    const space = /^\s/.test(body.value.slice(body.selectionStart)) ? '' : ' ';
    body.setRangeText(`${candidate.text}${space}`, typing.start, body.selectionStart, 'end');
    if (space === '') body.setSelectionRange(body.selectionStart + 1, body.selectionStart + 1);
    picked(candidate.text);
    close();
    // 宛先の反映と、書きかけの控え
    body.dispatchEvent(new Event('input', { bubbles: true }));
    body.focus();
  };

  const suggest = () => {
    const typing = document.activeElement === body ? suggestion() : null;
    if (typing === null) return close();
    shown = typing.found;
    active = 0;
    list.replaceChildren(
      ...shown.map((candidate, i) => {
        const option = el('div', '');
        option.id = `mention-${i}`;
        option.setAttribute('role', 'option');
        option.append(...candidate.parts());
        // 入力欄からフォーカスを移さない
        option.addEventListener('pointerdown', (event) => event.preventDefault());
        option.addEventListener('click', () => pick(candidate));
        return option;
      }),
    );
    list.hidden = false;
    body.setAttribute('aria-expanded', 'true');
    highlight();
  };

  body.addEventListener('compositionend', suggest);
  body.addEventListener('click', suggest);
  body.addEventListener('blur', close);
  body.addEventListener('keydown', (event) => {
    if (list.hidden || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      active = (active + (event.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length;
      highlight();
    } else if ((event.key === 'Enter' && !event.metaKey && !event.ctrlKey) || event.key === 'Tab') {
      const candidate = shown[active];
      if (candidate !== undefined) pick(candidate);
    } else if (event.key === 'Escape') close();
    else return;
    event.preventDefault();
  });

  return suggest;
}
