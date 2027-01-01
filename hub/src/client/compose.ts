// 入力欄の宛先（複数）と、`@` で選ぶメンション。
// 宛先の正本は、フォームのチェックボックス。本文のメンションは、それに印を付ける
import { mentionsIn } from '../../../shared/mention.ts';
import { typingMention } from './mention.ts';

export interface Draft {
  readonly body: string;
  readonly to: string[];
  /** 本文に名前を書いたが、宛先から外したもの */
  readonly excluded: string[];
}

export interface Composer {
  /** 宛先がなければ、理由を出して false */
  ready(): boolean;
  draft(): Draft;
  restore(draft: Draft): void;
  /** 参加者の状態が変わったら、呼ぶ */
  refresh(): void;
}

const STATE_LABEL: Record<string, string> = {
  online: '接続中',
  busy: '処理中',
  stale: '応答なし',
  offline: '切断',
  unregistered: '未登録',
};

interface Candidate {
  readonly address: string;
  readonly state: string;
  readonly role: string;
}

export function composer(form: HTMLFormElement): Composer {
  const body = form.elements.namedItem('body') as HTMLTextAreaElement;
  const boxes = [...form.querySelectorAll<HTMLInputElement>('input[name="to"]')];
  const list = form.querySelector('.mentions') as HTMLElement;
  const at = form.querySelector('.at') as HTMLButtonElement;
  const send = form.querySelector('button[type="submit"]') as HTMLButtonElement;
  const status = form.querySelector('.recipients-note') as HTMLElement;
  /** 本文のメンションで入れた宛先 */
  const mentioned = new Set<string>();
  const excluded = new Set<string>();
  let shown: Candidate[] = [];
  let active = 0;

  /** 参加者の状態は、画面の上の一覧（5 秒ごとに読み直す）が持つ */
  const members = (): Candidate[] =>
    [...document.querySelectorAll<HTMLElement>('[data-part="members"] li[data-address]')].map((li) => ({
      address: li.dataset.address ?? '',
      state: li.dataset.state ?? 'offline',
      role: li.dataset.role ?? '',
    }));

  const chosen = () => boxes.filter((box) => box.checked).map((box) => box.value);

  const update = () => {
    const to = chosen();
    const label = send.querySelector('span') as HTMLElement;
    label.textContent = to.length > 1 ? `${to.length} 件に送る` : '送る';
    const states = new Map(members().map((m) => [m.address, m.state]));
    // 切断・未登録は直す必要があるので目立たせ、作業中は知らせるだけ
    const problems: string[] = [];
    const notes: string[] = [];
    for (const box of boxes) {
      const state = states.get(box.value) ?? 'offline';
      const dot = box.parentElement?.querySelector('.dot');
      if (dot != null) dot.className = `dot state-${state}`;
      if (!box.checked) continue;
      if (state === 'offline') problems.push(`${box.value} は切断中です。接続したら届きます`);
      else if (state === 'stale') problems.push(`${box.value} は応答がありません。届くのが遅れるかもしれません`);
      else if (state === 'unregistered') problems.push(`${box.value} は登録がないので送れません`);
      // この会話の中の作業は、上に処理中の行が出ている
      else if (state === 'busy' && document.querySelector(`.pending [data-address="${box.value}"]`) === null)
        notes.push(`${box.value} は別の作業中です。送ると順番待ちになります`);
    }
    status.textContent = [...problems, ...notes].join(' ／ ');
    status.classList.toggle('quiet', problems.length === 0);
    status.hidden = status.textContent === '';
  };

  /** 本文のメンションを、宛先に反映する */
  const sync = () => {
    const names = mentionsIn(body.value);
    for (const box of boxes) {
      const address = box.value;
      if (names.has(address)) {
        if (!box.checked && !excluded.has(address)) {
          box.checked = true;
          mentioned.add(address);
        }
        continue;
      }
      excluded.delete(address);
      if (mentioned.delete(address)) box.checked = false;
    }
    update();
  };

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

  const pick = (candidate: Candidate) => {
    const typing = typingMention(body.value, body.selectionStart);
    if (typing === null) return close();
    const space = /^\s/.test(body.value.slice(body.selectionStart)) ? '' : ' ';
    body.setRangeText(`@${candidate.address}${space}`, typing.start, body.selectionStart, 'end');
    if (space === '') body.setSelectionRange(body.selectionStart + 1, body.selectionStart + 1);
    excluded.delete(candidate.address);
    close();
    // 宛先の反映と、書きかけの控え
    body.dispatchEvent(new Event('input', { bubbles: true }));
    body.focus();
  };

  const suggest = () => {
    const typing = typingMention(body.value, body.selectionStart);
    if (typing === null || document.activeElement !== body) return close();
    const found = members().filter((m) => m.address.includes(typing.query));
    // 打ち終えた名前だけが残ったら、候補はいらない
    if (found.length === 0 || (found.length === 1 && found[0]?.address === typing.query)) return close();
    shown = found;
    active = 0;
    list.replaceChildren(
      ...shown.map((candidate, i) => {
        const option = document.createElement('div');
        option.id = `mention-${i}`;
        option.setAttribute('role', 'option');
        const dot = document.createElement('span');
        dot.className = `dot state-${candidate.state}`;
        const name = document.createElement('b');
        name.textContent = candidate.address;
        const state = document.createElement('small');
        state.textContent = STATE_LABEL[candidate.state] ?? candidate.state;
        const role = document.createElement('span');
        role.className = 'role';
        role.textContent = candidate.role;
        option.append(dot, name, state, role);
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

  for (const box of boxes) {
    box.addEventListener('change', () => {
      mentioned.delete(box.value);
      if (box.checked) excluded.delete(box.value);
      else if (mentionsIn(body.value).has(box.value)) excluded.add(box.value);
      update();
    });
  }
  body.addEventListener('input', (event) => {
    sync();
    // 変換の途中の文字で、候補を出し直さない
    if (!(event instanceof InputEvent && event.isComposing)) suggest();
  });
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

  at.hidden = false;
  at.addEventListener('pointerdown', (event) => event.preventDefault());
  at.addEventListener('click', () => {
    body.focus();
    const before = body.value.slice(0, body.selectionStart);
    body.setRangeText(before === '' || /\s$/.test(before) ? '@' : ' @', body.selectionStart, body.selectionEnd, 'end');
    body.dispatchEvent(new Event('input', { bubbles: true }));
  });

  update();

  return {
    ready() {
      if (chosen().length > 0) return true;
      status.textContent = '宛先を選ぶか、本文に @ で指定してください';
      status.classList.remove('quiet');
      status.hidden = false;
      body.focus();
      return false;
    },
    draft: () => ({ body: body.value, to: chosen(), excluded: [...excluded] }),
    restore(draft) {
      body.value = draft.body;
      for (const box of boxes) box.checked = draft.to.includes(box.value);
      excluded.clear();
      for (const address of draft.excluded) excluded.add(address);
      mentioned.clear();
      for (const address of mentionsIn(draft.body)) if (draft.to.includes(address)) mentioned.add(address);
      update();
    },
    refresh: update,
  };
}
