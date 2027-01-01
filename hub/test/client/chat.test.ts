// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ENTRY = (id: string) => `<li class="msg" data-id="${id}"><div class="meta">m</div><div class="body">x</div></li>`;
const KEY = 'sympathy:compose:/';

let scrolled: ScrollToOptions[];
let response: { type: string; ok: boolean; text: () => Promise<string> };

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  sessionStorage.clear();
  scrolled = [];
  response = { type: 'basic', ok: true, text: async () => '' };
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('fetch', async () => response);
  document.body.innerHTML = `
    <div id="live">
      <ol data-part="timeline">${ENTRY('a')}</ol>
      <ul data-part="pending"><li><time data-seconds="59">0:59</time></li></ul>
    </div>
    <button class="jump" hidden><span>最新へ</span></button>
    <ul data-part="members"><li data-address="mac/app" data-state="online"></li></ul>
    <form id="compose">
      <div class="mentions" hidden></div>
      <input type="checkbox" name="to" value="mac/app">
      <textarea name="body"></textarea>
      <ul class="picked"></ul>
      <label class="pick" hidden><input type="file"></label>
      <button type="button" class="at" hidden></button>
      <button type="submit"><span>送る</span></button>
      <p class="recipients-note" hidden></p><p class="note" hidden></p>
    </form>`;
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

// 画面のスクリプトは読み込んだ時に動くので、DOM を用意してから読む（静的な import は使えない）
const load = () => import('../../src/client/chat.ts');
const body = () => document.querySelector('textarea') as HTMLTextAreaElement;
const box = () => document.querySelector('input[name="to"]') as HTMLInputElement;
const jump = () => document.querySelector('.jump') as HTMLButtonElement;

/** 末尾から離れた位置にする */
function scrollAway(): HTMLElement {
  const live = document.getElementById('live') as HTMLElement;
  Object.defineProperties(live, {
    scrollHeight: { value: 1000, configurable: true },
    clientHeight: { value: 300, configurable: true },
  });
  live.scrollTo = ((options: ScrollToOptions) => void scrolled.push(options)) as typeof live.scrollTo;
  live.scrollTop = 100;
  live.dispatchEvent(new Event('scroll'));
  return live;
}

describe('会話の画面', () => {
  it('上を読んでいる間に届いた発言を数え、「最新へ」で末尾へ移る', async () => {
    await load();
    const live = scrollAway();
    expect(jump().hidden).toBe(false);
    expect(jump().textContent).toBe('最新へ');
    response.text = async () => `<ol data-part="timeline">${ENTRY('a')}${ENTRY('b')}${ENTRY('c')}</ol>`;
    await vi.advanceTimersByTimeAsync(5000);
    expect(jump().textContent).toBe('新しい発言 2 件');
    expect(live.scrollTop).toBe(100);
    jump().click();
    expect(scrolled).toEqual([{ top: 1000, behavior: 'smooth' }]);
  });

  it('処理中の経過時間は、読み直しを待たずに進む', async () => {
    await load();
    await vi.advanceTimersByTimeAsync(2000);
    expect(document.querySelector('time')?.textContent).toBe('1:01');
  });

  it('書きかけは控え、画面を開き直すと本文・宛先・除外を戻す', async () => {
    await load();
    body().value = '@mac/app お願い';
    body().dispatchEvent(new InputEvent('input', { bubbles: true }));
    box().click();
    expect(JSON.parse(sessionStorage.getItem(KEY) ?? '')).toEqual({
      body: '@mac/app お願い',
      to: [],
      excluded: ['mac/app'],
    });
    vi.resetModules();
    body().value = '';
    await load();
    expect(body().value).toBe('@mac/app お願い');
    expect(box().checked).toBe(false);
  });

  it('送れた後の画面では、控えを捨てて URL の印を消す', async () => {
    sessionStorage.setItem(KEY, JSON.stringify({ body: 'old', to: [], excluded: [] }));
    history.replaceState(null, '', '/?sent=1&to=mac%2Fapp');
    await load();
    expect(body().value).toBe('');
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(location.search).toBe('?to=mac%2Fapp');
  });

  it('⌘/Ctrl + Enter は、宛先があるときだけ送る', async () => {
    await load();
    const form = document.querySelector('form') as HTMLFormElement;
    const submitted: boolean[] = [];
    form.requestSubmit = () => {
      const event = new Event('submit', { cancelable: true });
      form.dispatchEvent(event);
      submitted.push(!event.defaultPrevented);
    };
    const enter = () =>
      body().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, cancelable: true }));
    enter();
    box().click();
    enter();
    enter();
    // 二度押しは、2 回目を送らない
    expect(submitted).toEqual([false, true, false]);
  });

  it('「添える」は、本文の末尾に共有ファイルの名前を足す', async () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<ul data-part="shared"><li data-name="a.md" data-version="1" data-size="1 B"></li></ul><button data-insert="a.md">添える</button>',
    );
    await load();
    (document.querySelector('[data-insert]') as HTMLButtonElement).click();
    expect(body().value).toBe('#a.md ');
    expect(document.querySelector('.picked li[data-ref="a.md"]')).not.toBeNull();
  });
});
