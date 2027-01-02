// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

// 読み直しは、`pagehide` の後に、同じ DOM を作り直してスクリプトを読み込み直すことで表す
// （読み込みのたびに動くので、静的な `import` では試せない）
const draw = (): HTMLElement => {
  document.body.innerHTML = '<main class="main"><div class="scroll"></div></main><aside id="detail"></aside>';
  return document.getElementById('detail') as HTMLElement;
};
const load = async (): Promise<void> => {
  vi.resetModules();
  await import('../../src/client/keep-scroll.ts');
};

beforeEach(() => {
  sessionStorage.clear();
  history.replaceState(null, '', '/admin/chat/w/s');
});

describe('読み直しの前後のスクロール', () => {
  it('同じ画面なら戻し、別の画面には持ち込まない', async () => {
    draw();
    await load();
    (document.getElementById('detail') as HTMLElement).scrollTop = 120;
    dispatchEvent(new Event('pagehide'));

    let detail = draw();
    await load();
    expect(detail.scrollTop).toBe(120);

    detail.scrollTop = 80;
    dispatchEvent(new Event('pagehide'));
    history.replaceState(null, '', '/admin/files');
    detail = draw();
    await load();
    expect(detail.scrollTop).toBe(0);
  });
});
