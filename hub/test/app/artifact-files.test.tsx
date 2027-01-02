/** @jsxImportSource react */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, stubDialog, teardown, tick } from './artifact-support.tsx';

vi.mock('../../src/app/components/layout.tsx', () => ({ useNav: () => ({ viewer: { admin: false } }) }));

let requests: { url: string; method: string }[];
let refuse: { status: number; message: string } | null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  requests = [];
  refuse = null;
  stubDialog();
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
});
afterEach(teardown);

const sent = () => requests.filter((r) => r.method === 'POST');
const request = () => ({ name: 'data.csv', blob: new Blob(['a,b\n1,2']), base: 2 });

/** 枠からの保存の依頼 */
async function save(data: object) {
  const app = await mount();
  await app.ask({ sympathy: 'files', id: 1, op: 'save', ...data });
  // jsdom の Blob の読み取りを待つ
  await tick(10);
  return app;
}

describe('アプリからの共有ファイルの保存', () => {
  it('本人が押すまで何も送らず、押したら上げてから保存して版を返す', async () => {
    const app = await save(request());
    expect(app.dialog()?.querySelector('[data-name]')?.textContent).toBe('data.csv');
    expect(app.dialog()?.querySelector('[data-preview]')?.textContent).toBe('a,b\n1,2');
    // 開いた直後の押下は、受け付けない
    await app.press('保存');
    await tick(10_000);
    expect(sent()).toEqual([]);
    expect(app.result(1)).toBeUndefined();

    await app.press('保存');
    expect(sent().map((r) => r.url)).toEqual(['/admin/files?name=data.csv', '/admin/artifacts/a/files']);
    expect(app.result(1)).toEqual({ sympathy: 'result', id: 1, value: { version: 3 }, error: null });
  });

  it('確認では、見えない文字を消さずに番号で見せる', async () => {
    const app = await save({ name: 'a.txt', blob: new Blob(['ab\u202ecd\u200b']) });
    expect(app.dialog()?.querySelector('[data-preview]')?.textContent).toBe('ab⟨U+202E⟩cd⟨U+200B⟩');
  });

  it('やめたら、何も送らずに失敗を返す', async () => {
    const app = await save(request());
    await app.press('やめる');
    expect(sent()).toEqual([]);
    expect(app.result(1)).toEqual({ sympathy: 'result', id: 1, value: null, error: '保存は取り消されました' });
  });

  it('版の衝突は、確認の画面に出し、閉じたらアプリへ返す', async () => {
    refuse = { status: 409, message: '別の版（版 3）が出ています' };
    const app = await save(request());
    await tick(1000);
    await app.press('保存');
    expect(app.dialog()?.querySelector('[role="alert"]')?.textContent).toBe(refuse.message);
    await app.press('やめる');
    expect(app.result(1)).toEqual({ sympathy: 'result', id: 1, value: null, error: refuse.message });
  });

  it('見えない文字を含む名前は、確認を出さずに断る', async () => {
    const app = await save({ ...request(), name: 'a\u202Etxt.exe' });
    expect(app.result(1)?.error).toContain('使えないファイル名');
    expect(app.dialog()).toBeNull();
    expect(sent()).toEqual([]);
  });
});
