// @vitest-environment jsdom
/** @jsxImportSource react */
// 入力欄の宛先とメンション・候補・共有ファイル・添付
import { act, cleanup, fireEvent } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '../../../shared/protocol.ts';
import { Composer, type ComposerHandle } from '../../src/app/components/chat/composer.tsx';
import { fakeHub, member, mount, stubBrowser, tick } from './chat-fixtures.tsx';

const PATH = '/admin/chat/w/s';
const KEY = `sympathy:compose:${PATH}`;
const members = [
  member('mac/app', { rules: { role: '実装', readOnly: false, attach: true, model: '', effort: '' } }),
  member('pc/lib', { link: 'offline' }),
];
const shared = [
  { name: '設計 メモ.md', version: 2, fileId: 'f', size: 1200, type: 'text/markdown', by: 'x', updatedAt: 0 },
];

let container: HTMLElement;
const handle = createRef<ComposerHandle>();

const show = async () => {
  ({ container } = await mount(
    <Composer ref={handle} path={PATH} members={members} shared={shared} working={new Set()} />,
  ));
};

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  stubBrowser();
  fakeHub();
});

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const body = () => container.querySelector('textarea') as HTMLTextAreaElement;
const box = (address: string) => container.querySelector(`input[value="${address}"]`) as HTMLInputElement;
const type = (text: string) => {
  body().focus();
  fireEvent.input(body(), { target: { value: text, selectionStart: text.length, selectionEnd: text.length } });
};
/** 押して、ブラウザの既定の動きが止まったか */
const key = (name: string, init: KeyboardEventInit = {}) => !fireEvent.keyDown(body(), { key: name, ...init });
const options = () => [...container.querySelectorAll('[role="option"]')];
const draft = () => JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { to: string[]; excluded: string[] };
const checked = () => members.map((m) => m.address).filter((address) => box(address).checked);
const status = () => container.querySelector('[role="status"]')?.textContent;

describe('宛先とメンション', () => {
  it('本文のメンションは宛先に印を付け、消すと外す', async () => {
    await show();
    type('@mac/app お願い');
    expect(checked()).toEqual(['mac/app']);
    type('お願い');
    expect(checked()).toEqual([]);
  });

  it('本文に名前があっても、手で外した宛先は付け直さない。名前を消すと、除外も忘れる', async () => {
    await show();
    type('@mac/app お願い');
    fireEvent.click(box('mac/app'));
    type('@mac/app お願いします');
    expect(draft()).toMatchObject({ to: [], excluded: ['mac/app'] });
    type('お願いします');
    expect(draft().excluded).toEqual([]);
    type('@mac/app');
    expect(checked()).toEqual(['mac/app']);
  });

  it('候補は矢印で選び、Enter で本文に入れて宛先にする', async () => {
    await show();
    type('依頼 @');
    expect(options().map((o) => o.textContent)).toEqual(['mac/app接続中実装', 'pc/lib切断']);
    key('ArrowDown');
    expect(options()[1]?.getAttribute('aria-selected')).toBe('true');
    expect(body().getAttribute('aria-activedescendant')).toBe('mention-1');
    expect(key('Enter')).toBe(true);
    expect(body().value).toBe('依頼 @pc/lib ');
    expect(body().selectionStart).toBe(body().value.length);
    expect(options()).toEqual([]);
    expect(checked()).toEqual(['pc/lib']);
    expect(status()).toBe('pc/lib は切断中です。接続したら届きます');
  });

  it('Escape で候補を閉じると、Enter は素通しする', async () => {
    await show();
    type('@ma');
    expect(options()).toHaveLength(1);
    key('Escape');
    expect(options()).toEqual([]);
    expect(key('Enter')).toBe(false);
  });

  it('「宛先」は、カーソルの位置に @ を足して候補を出す', async () => {
    await show();
    type('依頼');
    fireEvent.click([...container.querySelectorAll('button')].find((b) => b.textContent === '宛先') as Element);
    expect(body().value).toBe('依頼 @');
    expect(options()).toHaveLength(2);
  });

  it('打ちかけを戻すと、宛先と除外も戻る', async () => {
    sessionStorage.setItem(KEY, JSON.stringify({ body: '@mac/app と @pc/lib', to: ['mac/app'], excluded: ['pc/lib'] }));
    await show();
    expect(body().value).toBe('@mac/app と @pc/lib');
    type('@mac/app と @pc/lib へ');
    expect(draft()).toMatchObject({ to: ['mac/app'], excluded: ['pc/lib'] });
    // 戻した宛先も、本文から名前を消せば外れる
    type('');
    expect(checked()).toEqual([]);
  });

  it('宛先がなければ送らず、理由を出す', async () => {
    const { sent } = fakeHub();
    await show();
    type('お願い');
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await tick();
    expect(status()).toBe('宛先を選ぶか、本文に @ で指定してください');
    expect(sent).toEqual([]);
  });
});

describe('共有ファイル', () => {
  const chips = () => [...container.querySelectorAll('li[data-ref]')];

  it('# の候補を選ぶと、版と大きさのチップが出て、× で本文から消える', async () => {
    await show();
    type('見て #設計');
    expect(options().map((o) => o.textContent)).toEqual(['設計 メモ.md版 21.2 KB']);
    key('Tab');
    expect(body().value).toBe('見て #設計 メモ.md ');
    expect(chips().map((c) => c.textContent)).toEqual(['#設計 メモ.md版 2・1.2 KB×']);
    fireEvent.click(chips()[0]?.querySelector('button') as Element);
    expect(body().value).toBe('見て ');
    expect(chips()).toEqual([]);
  });

  it('insert は、まだ指していないときだけ末尾に足す', async () => {
    await show();
    type('見て');
    act(() => handle.current?.insert('設計 メモ.md'));
    act(() => handle.current?.insert('設計 メモ.md'));
    expect(body().value).toBe('見て #設計 メモ.md ');
    expect(chips()).toHaveLength(1);
  });
});

describe('添付', () => {
  const file = (name: string, size = 1) => {
    const made = new File(['x'], name);
    Object.defineProperty(made, 'size', { value: size });
    return made;
  };
  const chosen = () => [...container.querySelectorAll('ul[aria-label="添えるもの"] li')].map((li) => li.textContent);

  it('貼り付けとドロップで足し、大きすぎるものと数を超えるものは断る', async () => {
    await show();
    fireEvent.paste(body(), { clipboardData: { files: [file('a.txt')] } });
    fireEvent.drop(container.querySelector('form') as Element, {
      dataTransfer: { types: ['Files'], files: [file('big.bin', LIMITS.file + 1)] },
    });
    expect(chosen()).toEqual(['a.txt1 B×']);
    expect(status()).toContain('big.bin は大きすぎます');
    fireEvent.paste(body(), {
      clipboardData: { files: Array.from({ length: LIMITS.files }, (_, i) => file(`f${i}`)) },
    });
    expect(chosen()).toHaveLength(LIMITS.files);
    expect(status()).toBe(`添付は ${LIMITS.files} 個までです`);
    fireEvent.click(container.querySelector('button[aria-label="a.txt を外す"]') as Element);
    expect(chosen()).toHaveLength(LIMITS.files - 1);
  });
});
