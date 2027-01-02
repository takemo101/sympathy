// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

beforeAll(async () => {
  // jsdom には <dialog> の開閉がない
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  await import('../../src/client/viewer-modal.ts');
});

beforeEach(() => {
  document.body.innerHTML = '<a href="/admin/files/f1/view" data-view="台本.md"><span>台本.md</span></a>';
});

/** 押して、ブラウザの移動が止まったか */
const click = (init: MouseEventInit = {}): boolean =>
  !document.querySelector('span')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));

describe('ファイルとアーティファクトのモーダル', () => {
  it('押すと移動せずに開き、閉じると中身ごと消える', () => {
    expect(click()).toBe(true);
    const dialog = document.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.querySelector('iframe')?.getAttribute('src')).toBe('/admin/files/f1/view?embed=1');
    expect(dialog.querySelector('a[download]')?.getAttribute('href')).toBe('/admin/files/f1');
    (dialog.querySelector('button.close') as HTMLButtonElement).click();
    expect(document.querySelector('dialog')).toBeNull();
  });

  it('新しいタブのボタンは、PDF のときだけ出す', () => {
    click();
    expect(document.querySelector('dialog a[target="_blank"]')).toBeNull();
    document.querySelector('dialog')?.close();
    (document.querySelector('a[data-view]') as HTMLElement).dataset.view = '資料.PDF';
    click();
    expect(document.querySelector('dialog a[target="_blank"]')?.getAttribute('href')).toBe('/admin/files/f1/view');
  });

  it('中で本物の確認が開いている間だけ、外の見出しを変える', () => {
    document.body.innerHTML = '<a href="/admin/artifacts/a1" data-app="売上表"><span>売上表</span></a>';
    click();
    const dialog = document.querySelector('dialog') as HTMLDialogElement;
    const frame = dialog.querySelector('iframe') as HTMLIFrameElement;
    // jsdom は枠の中を読み込まないので、中の文書を差し替える
    const inner = document.implementation.createHTMLDocument();
    Object.defineProperty(frame, 'contentDocument', { value: inner });
    frame.dispatchEvent(new Event('load'));
    const popover = inner.body.appendChild(inner.createElement('div'));
    // jsdom は `:popover-open` を解せない
    let open: Element | null = popover;
    inner.querySelector = () => open;
    popover.dispatchEvent(new Event('toggle'));
    expect(dialog.classList.contains('confirming')).toBe(true);
    open = null;
    popover.dispatchEvent(new Event('toggle'));
    expect(dialog.classList.contains('confirming')).toBe(false);
  });

  it('修飾キーを押した場合は、ブラウザに任せる', () => {
    expect(click({ metaKey: true })).toBe(false);
    expect(document.querySelector('dialog')).toBeNull();
  });

  it('アーティファクトは「ページで開く」を出し、外側を押しても閉じない', () => {
    document.body.innerHTML = '<a href="/admin/artifacts/a1" data-app="売上表"><span>売上表</span></a>';
    expect(click()).toBe(true);
    const dialog = document.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.querySelector('iframe')?.getAttribute('src')).toBe('/admin/artifacts/a1?embed=1');
    expect(dialog.querySelector('header a')?.getAttribute('href')).toBe('/admin/artifacts/a1');
    expect(dialog.querySelector('a[download]')).toBeNull();
    dialog.click();
    expect(document.querySelector('dialog')).not.toBeNull();
  });
});
