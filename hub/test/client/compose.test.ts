// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type Composer, composer } from '../../src/client/compose.ts';

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
});

let form: HTMLFormElement;
let body: HTMLTextAreaElement;
let compose: Composer;

beforeEach(() => {
  document.body.innerHTML = `
    <ul data-part="members">
      <li data-address="mac/app" data-state="online" data-role="実装"></li>
      <li data-address="pc/lib" data-state="offline" data-role=""></li>
    </ul>
    <ul data-part="shared"><li data-name="設計 メモ.md" data-version="2" data-size="1.2 KB"></li></ul>
    <form id="compose">
      <div class="mentions" hidden></div>
      <input type="checkbox" name="to" value="mac/app"><input type="checkbox" name="to" value="pc/lib">
      <textarea name="body"></textarea>
      <ul class="picked"></ul>
      <button type="button" class="at" hidden></button>
      <button type="submit"><span>送る</span></button>
      <p class="recipients-note" hidden></p>
    </form>`;
  form = document.querySelector('form') as HTMLFormElement;
  body = form.querySelector('textarea') as HTMLTextAreaElement;
  compose = composer(form);
  body.focus();
});

const type = (text: string) => {
  body.value = text;
  body.setSelectionRange(text.length, text.length);
  body.dispatchEvent(new InputEvent('input', { bubbles: true }));
};
const key = (name: string) => {
  const event = new KeyboardEvent('keydown', { key: name, cancelable: true, bubbles: true });
  body.dispatchEvent(event);
  return event;
};
const box = (address: string) => form.querySelector(`input[value="${address}"]`) as HTMLInputElement;
const options = () => [...form.querySelectorAll('.mentions [role="option"]')];

describe('宛先とメンション', () => {
  it('本文のメンションは宛先に印を付け、消すと外す', () => {
    type('@mac/app お願い');
    expect(compose.draft().to).toEqual(['mac/app']);
    type('お願い');
    expect(compose.draft().to).toEqual([]);
  });

  it('本文に名前があっても、手で外した宛先は付け直さない。名前を消すと、除外も忘れる', () => {
    type('@mac/app お願い');
    box('mac/app').click();
    type('@mac/app お願いします');
    expect(compose.draft()).toMatchObject({ to: [], excluded: ['mac/app'] });
    type('お願いします');
    expect(compose.draft().excluded).toEqual([]);
    type('@mac/app');
    expect(compose.draft().to).toEqual(['mac/app']);
  });

  it('候補は矢印で選び、Enter で本文に入れて宛先にする', () => {
    type('依頼 @');
    expect(options().map((o) => o.textContent)).toEqual(['mac/app接続中実装', 'pc/lib切断']);
    key('ArrowDown');
    expect(options()[1]?.getAttribute('aria-selected')).toBe('true');
    expect(key('Enter').defaultPrevented).toBe(true);
    expect(body.value).toBe('依頼 @pc/lib ');
    expect(form.querySelector<HTMLElement>('.mentions')?.hidden).toBe(true);
    expect(compose.draft().to).toEqual(['pc/lib']);
    expect(form.querySelector('.recipients-note')?.textContent).toBe('pc/lib は切断中です。接続したら届きます');
  });

  it('Escape で候補を閉じると、Enter は素通しする', () => {
    type('@ma');
    key('Escape');
    expect(form.querySelector<HTMLElement>('.mentions')?.hidden).toBe(true);
    expect(key('Enter').defaultPrevented).toBe(false);
  });

  it('打ちかけを戻すと、宛先と除外も戻る', () => {
    compose.restore({ body: '@mac/app と @pc/lib', to: ['mac/app'], excluded: ['pc/lib'] });
    type('@mac/app と @pc/lib へ');
    expect(compose.draft()).toMatchObject({ to: ['mac/app'], excluded: ['pc/lib'] });
    // 戻した宛先も、本文から名前を消せば外れる
    type('');
    expect(compose.draft().to).toEqual([]);
  });

  it('宛先がなければ送れず、理由を出す', () => {
    expect(compose.ready()).toBe(false);
    expect((form.querySelector('.recipients-note') as HTMLElement).hidden).toBe(false);
    box('mac/app').click();
    expect(compose.ready()).toBe(true);
  });
});

describe('共有ファイル', () => {
  const chips = () => [...form.querySelectorAll('.picked li[data-ref]')];

  it('# の候補を選ぶと、版と大きさのチップが出て、× で本文から消える', () => {
    type('見て #設計');
    expect(options().map((o) => o.textContent)).toEqual(['設計 メモ.md版 21.2 KB']);
    key('Tab');
    expect(body.value).toBe('見て #設計 メモ.md ');
    expect(chips().map((c) => c.textContent)).toEqual(['#設計 メモ.md版 2・1.2 KB×']);
    chips()[0]?.querySelector('button')?.click();
    expect(body.value).toBe('見て ');
    expect(chips()).toEqual([]);
  });

  it('insert は、まだ指していないときだけ末尾に足す', () => {
    type('見て');
    compose.insert('設計 メモ.md');
    compose.insert('設計 メモ.md');
    expect(body.value).toBe('見て #設計 メモ.md ');
    expect(chips()).toHaveLength(1);
  });
});
