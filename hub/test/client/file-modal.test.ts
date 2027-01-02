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
  await import('../../src/client/file-modal.ts');
});

beforeEach(() => {
  document.body.innerHTML = '<a href="/admin/files/f1/view" data-view="台本.md"><span>台本.md</span></a>';
});

/** 押して、ブラウザの移動が止まったか */
const click = (init: MouseEventInit = {}): boolean =>
  !document.querySelector('span')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));

describe('ファイルを見るモーダル', () => {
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

  it('修飾キーを押した場合は、ブラウザに任せる', () => {
    expect(click({ metaKey: true })).toBe(false);
    expect(document.querySelector('dialog')).toBeNull();
  });
});
