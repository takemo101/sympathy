// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 画面のスクリプトは読み込んだ時に動くので、DOM を用意してから `import()` する
let requests: { url: string; method: string }[];
let answers: { sympathy?: string; id?: number; value?: unknown; error?: string | null }[];
let refuse: { status: number; message: string } | null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  requests = [];
  answers = [];
  refuse = null;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    requests.push({ url, method });
    if (url.startsWith('/admin/files?')) return Response.json({ id: 'uploaded' }, { status: 201 });
    if (url === '/admin/artifacts/a/files' && method === 'POST') {
      return refuse === null
        ? Response.json({ version: 3 })
        : Response.json({ message: refuse.message }, { status: refuse.status });
    }
    return Response.json({ revision: 0 });
  });
  // jsdom には popover がない
  HTMLElement.prototype.showPopover = () => {};
  HTMLElement.prototype.hidePopover = () => {};
  document.body.innerHTML = `<div data-artifact data-version="1" data-state="/admin/artifacts/a/state"></div>
    <dialog id="artifact-file"><b data-name></b><span data-size></span><p data-version></p><p data-note></p>
    <pre data-preview></pre><p data-failed></p><button data-confirm></button></dialog>`;
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** 枠からの保存の依頼 */
async function ask(data: object) {
  await import('../../src/client/artifact.ts');
  const frame = (document.querySelector('iframe') as HTMLIFrameElement).contentWindow as Window;
  frame.postMessage = ((message: unknown) => void answers.push(message as object)) as Window['postMessage'];
  window.dispatchEvent(
    new MessageEvent('message', { source: frame, data: { sympathy: 'files', id: 1, op: 'save', ...data } }),
  );
  await vi.advanceTimersByTimeAsync(0);
}

const sent = () => requests.filter((r) => r.method === 'POST');
const results = () => answers.filter((a) => a.sympathy === 'result');
const dialog = () => document.getElementById('artifact-file') as HTMLElement;
const press = async () => {
  (dialog().querySelector('[data-confirm]') as HTMLButtonElement).click();
  await vi.advanceTimersByTimeAsync(0);
};
const close = async () => {
  dialog().dispatchEvent(Object.assign(new Event('toggle'), { newState: 'closed' }));
  await vi.advanceTimersByTimeAsync(0);
};

const request = () => ({ name: 'data.csv', blob: new Blob(['a,b\n1,2']), base: 2 });

describe('アプリからの共有ファイルの保存', () => {
  it('本人が押すまで何も送らず、押したら上げてから保存して版を返す', async () => {
    await ask(request());
    expect(dialog().querySelector('[data-name]')?.textContent).toBe('data.csv');
    expect(dialog().querySelector('[data-preview]')?.textContent).toBe('a,b\n1,2');
    // 開いた直後の押下は、受け付けない
    await press();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent()).toEqual([]);
    expect(results()).toEqual([]);

    await press();
    expect(sent().map((r) => r.url)).toEqual(['/admin/files?name=data.csv', '/admin/artifacts/a/files']);
    expect(results()).toEqual([{ sympathy: 'result', id: 1, value: { version: 3 }, error: null }]);
  });

  it('モーダルの中では、確認が見える前から閉じるまで、外の画面に印を付ける', async () => {
    const modal = document.createElement('dialog');
    modal.className = 'viewer';
    const outer = modal.appendChild(document.createElement('iframe'));
    Object.defineProperty(window, 'frameElement', { value: outer, configurable: true });
    document.body.classList.add('embed');
    let markedWhenShown = false;
    HTMLElement.prototype.showPopover = () => {
      markedWhenShown = modal.classList.contains('confirming');
    };
    try {
      await ask(request());
      expect(markedWhenShown).toBe(true);
      await close();
      expect(modal.classList.contains('confirming')).toBe(false);
    } finally {
      Object.defineProperty(window, 'frameElement', { value: null, configurable: true });
      document.body.classList.remove('embed');
    }
  });

  it('モーダル用の表示を直に開いたときは、確認を出さない', async () => {
    document.body.classList.add('embed');
    try {
      await ask(request());
      expect(results()).toEqual([{ sympathy: 'result', id: 1, value: null, error: 'この画面では使えません' }]);
    } finally {
      document.body.classList.remove('embed');
    }
  });

  it('確認では、見えない文字を消さずに番号で見せる', async () => {
    await ask({ name: 'a.txt', blob: new Blob(['ab\u202ecd\u200b']) });
    expect(dialog().querySelector('[data-preview]')?.textContent).toBe('ab⟨U+202E⟩cd⟨U+200B⟩');
  });

  it('やめたら、何も送らずに失敗を返す', async () => {
    await ask(request());
    await close();
    expect(sent()).toEqual([]);
    expect(results()).toEqual([{ sympathy: 'result', id: 1, value: null, error: '保存は取り消されました' }]);
  });

  it('版の衝突は、確認の画面に出し、閉じたらアプリへ返す', async () => {
    refuse = { status: 409, message: '別の版（版 3）が出ています' };
    await ask(request());
    await vi.advanceTimersByTimeAsync(1000);
    await press();
    expect(dialog().querySelector('[data-failed]')?.textContent).toBe(refuse.message);
    await close();
    expect(results()).toEqual([{ sympathy: 'result', id: 1, value: null, error: refuse.message }]);
  });

  it('見えない文字を含む名前は、確認を出さずに断る', async () => {
    await ask({ ...request(), name: 'a\u202Etxt.exe' });
    expect(results()[0]?.error).toContain('使えないファイル名');
    expect(sent()).toEqual([]);
  });
});
