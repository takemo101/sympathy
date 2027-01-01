// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 画面のスクリプトは読み込んだ時に動くので、各テストで DOM を用意してから `import()` する
const assign = vi.fn();
let requests: string[];

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  requests = [];
  vi.stubGlobal('location', { assign });
  // ログインが切れたハブ：`redirect: 'manual'` なら移動が返り、そうでなければ移動先の HTML が届く
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    requests.push(url);
    return init?.redirect === 'manual'
      ? ({ type: 'opaqueredirect', ok: false, status: 0 } as Response)
      : new Response('<!DOCTYPE html>', { status: 200 });
  });
  document.body.innerHTML = '<div data-artifact data-version="1" data-state="/admin/artifacts/a/state"></div>';
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  assign.mockReset();
});

describe('アーティファクトの画面でログインが切れたとき', () => {
  it('読み直しは、ログイン画面へ移る', async () => {
    await import('../../src/client/artifact.ts');
    await vi.advanceTimersByTimeAsync(0);
    expect(requests).toEqual(['/admin/artifacts/a/state?since=-1']);
    expect(assign).toHaveBeenCalledWith('/admin/login');
  });

  it('アプリの書き込みは、ログイン画面へ移り、失敗の理由を枠へ返す', async () => {
    await import('../../src/client/artifact.ts');
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    const answers: unknown[] = [];
    const window_ = frame.contentWindow as Window;
    window_.postMessage = ((message: unknown) => void answers.push(message)) as Window['postMessage'];
    assign.mockReset();
    window.dispatchEvent(new MessageEvent('message', { source: window_, data: { sympathy: 'set', id: 1, key: 'k' } }));
    await vi.advanceTimersByTimeAsync(0);
    expect(assign).toHaveBeenCalledWith('/admin/login');
    expect(answers).toContainEqual({ sympathy: 'result', id: 1, value: null, error: 'ログインの期限が切れました' });
  });
});
