/** @jsxImportSource react */
// @vitest-environment jsdom
import { fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, stubDialog, teardown, tick, view } from './artifact-support.tsx';

const viewer = vi.hoisted(() => ({ admin: false }));
vi.mock('../../src/app/components/layout.tsx', () => ({ useNav: () => ({ viewer }) }));

const assign = vi.fn();
let posts: { url: string; body: unknown }[];

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  posts = [];
  viewer.admin = false;
  stubDialog();
  vi.stubGlobal('location', { assign });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') posts.push({ url, body: JSON.parse(String(init.body)) });
    return Response.json(url.endsWith('/send') ? { session: 's1' } : { revision: 0 });
  });
});
afterEach(() => {
  teardown();
  assign.mockReset();
  document.body.innerHTML = '';
});

/** ログインが切れたハブ：`redirect: 'manual'` なら移動が返る */
const expired = () =>
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) =>
    init?.redirect === 'manual'
      ? ({ type: 'opaqueredirect', ok: false, status: 0 } as Response)
      : new Response('<!DOCTYPE html>'),
  );

const send = (id: number, value: unknown = '調べて') => ({ sympathy: 'send', id, value, to: 'mac/app' });

describe('アーティファクトの枠', () => {
  it('隔離した枠に、表示する版の中身を出す', async () => {
    const { frame } = await mount();
    expect(frame().getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    expect(frame().getAttribute('src')).toBe('/admin/artifacts/a/frame?v=1');
  });

  it('止めた通信は知らせ、許可していない版にだけ出す', async () => {
    const blocked = { sympathy: 'blocked', uri: 'https://example.com/x' };
    const app = await mount();
    await app.ask(blocked);
    expect(app.getByRole('alert').textContent).toContain('接続先: example.com');
    expect(app.getByRole('alert').textContent).toContain('管理者に許可を依頼');
    expect(app.queryByRole('button', { name: '許可する…' })).toBeNull();
    app.unmount();

    const allowed = await mount({ ...view, artifact: { ...view.artifact, network: 1 } });
    await allowed.ask(blocked);
    expect(allowed.queryByRole('alert')).toBeNull();
  });
});

describe('アーティファクトの画面でログインが切れたとき', () => {
  it('読み直しは、ログイン画面へ移る', async () => {
    expired();
    await mount();
    expect(assign).toHaveBeenCalledWith('/admin/login');
  });

  it('アプリの書き込みは、ログイン画面へ移り、失敗の理由を枠へ返す', async () => {
    expired();
    const app = await mount();
    assign.mockReset();
    await app.ask({ sympathy: 'set', id: 1, key: 'k' });
    expect(assign).toHaveBeenCalledWith('/admin/login');
    expect(app.answers).toContainEqual({ sympathy: 'result', id: 1, value: null, error: 'ログインの期限が切れました' });
  });
});

describe('アプリが直列化できない値を渡したとき', () => {
  it('理由を返して、後の書き込みと表の依頼は続ける', async () => {
    const app = await mount();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    await app.ask({ sympathy: 'set', id: 1, key: 'k', value: 1n });
    await app.ask({ sympathy: 'set', id: 2, key: 'k', value: 2 });
    // 失敗が、同時に頼める数に残らない
    for (let id = 3; id < 110; id += 1) await app.ask({ sympathy: 'db', id, request: cyclic });
    await app.ask({ sympathy: 'db', id: 110, request: { op: 'list' } });

    expect(app.result(1)?.error).toEqual(expect.any(String));
    expect(app.result(2)?.error).toBeNull();
    expect(app.result(110)?.error).toBeNull();
    expect(posts.map((p) => p.url)).toEqual(['/admin/artifacts/a/state', '/admin/artifacts/a/db']);
  });
});

describe('アプリが頼む操作の確認', () => {
  it('手を止めて 800ms 経つまで押せず、連打の 2 回目も受け付けない', async () => {
    const app = await mount();
    await app.ask(send(1));
    await tick(700);
    // 押せるようになる前の操作は、数え直す
    fireEvent.keyDown(document.body, { key: 'a' });
    await tick(700);
    await app.press('送る');
    fireEvent.pointerDown(document.body);
    await tick(700);
    await app.press('送る');
    expect(posts).toEqual([]);
    await tick(800);
    await app.press('送る', 2);
    expect(posts).toEqual([]);
    await app.press('送る');
    expect(posts).toEqual([
      { url: '/admin/artifacts/a/send', body: { session: null, to: ['mac/app'], body: '調べて', version: 1 } },
    ]);
    expect(app.result(1)).toMatchObject({ value: true, error: null });
    expect(app.dialog()).toBeNull();

    // 次の送信の初期値は、いま送ったセッション
    await app.ask(send(2));
    expect(app.dialog()?.querySelector('select')?.value).toBe('s1');
  });

  it('宛先がなければ、理由を出して開いたままにする', async () => {
    const app = await mount();
    await app.ask({ sympathy: 'send', id: 1, value: 'x' });
    await tick(800);
    await app.press('送る');
    expect(app.getByRole('alert').textContent).toBe('宛先を選んでください');
    expect(app.result(1)).toBeUndefined();
    expect(posts).toEqual([]);
  });

  it('長い内容は、末尾まで見るまで送れない', async () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(500);
    const app = await mount();
    await app.ask(send(1, 'x\n'.repeat(100)));
    await tick(800);
    await app.press('送る');
    expect(posts).toEqual([]);
    const text = app.dialog()?.querySelector('textarea') as HTMLTextAreaElement;
    text.scrollTop = 500;
    fireEvent.scroll(text);
    await app.press('送る');
    expect(posts).toHaveLength(1);
    height.mockRestore();
  });

  it('一度に 1 つだけで、取り消した直後は 3 秒出さない', async () => {
    const app = await mount();
    await app.ask(send(1));
    await app.ask(send(2));
    expect(app.result(2)?.error).toBe('別の確認を表示中です');
    await app.press('やめる');
    expect(app.result(1)).toMatchObject({ value: false, error: null });
    await tick(2900);
    await app.ask(send(3));
    expect(app.result(3)?.error).toBe('取り消されました。少し待ってからやり直してください');
    await tick(100);
    await app.ask(send(4));
    expect(app.dialog()?.open).toBe(true);
  });

  it('このアプリの別の画面が開いている間は、出さない', async () => {
    const app = await mount();
    const other = document.body.appendChild(document.createElement('div'));
    other.dataset.slot = 'alert-dialog-content';
    await app.ask(send(1));
    expect(app.result(1)?.error).toBe('別の確認を表示中です');
    expect(app.dialog()).toBeNull();
  });

  it('Esc は確認だけを取り消し、下のモーダルには届けない', async () => {
    const app = await mount();
    const below = vi.fn();
    document.addEventListener('keydown', below, true);
    await app.ask(send(1));
    fireEvent.keyDown(app.dialog() as HTMLDialogElement, { key: 'Escape' });
    await tick();
    expect(below).not.toHaveBeenCalled();
    expect(app.result(1)).toMatchObject({ value: false });
    expect(app.dialog()).toBeNull();
    document.removeEventListener('keydown', below, true);
  });

  it('リンクは、http と https だけを、本人が押してから新しいタブで開く', async () => {
    const opened = vi.fn();
    vi.stubGlobal('open', opened);
    const app = await mount();
    await app.ask({ sympathy: 'open', id: 1, url: 'javascript:alert(1)' });
    await app.ask({ sympathy: 'open', id: 2, url: 'https://trusted@evil.example/' });
    expect(app.result(1)?.error).toBe('開けるのは http と https の URL だけです');
    expect(app.result(2)?.error).toBe('利用者名を含む URL は開けません');
    await app.ask({ sympathy: 'open', id: 3, url: 'https://example.com/a' });
    expect(app.dialog()?.querySelector('[data-host]')?.textContent).toBe('example.com');
    expect(opened).not.toHaveBeenCalled();
    await tick(800);
    await app.press('開く');
    expect(opened).toHaveBeenCalledWith('https://example.com/a', '_blank', 'noopener,noreferrer');
  });

  it('右のパネルや、本文が書ける role では、止めない', async () => {
    const app = await mount();
    const panel = document.body.appendChild(document.createElement('div'));
    panel.dataset.slot = 'sheet-content';
    panel.setAttribute('role', 'dialog');
    await app.ask(send(1));
    expect(app.dialog()?.open).toBe(true);
  });

  it('断った要求があっても、画面を離れると次の確認を出せる', async () => {
    const app = await mount();
    await app.ask(send(1));
    await app.ask(send(2));
    app.unmount();
    const next = await mount();
    await next.ask(send(3));
    expect(next.dialog()?.open).toBe(true);
  });
});

describe('アプリの枠を片付けたとき', () => {
  it('待っていた書き込みは、始めない', async () => {
    const first = Promise.withResolvers<Response>();
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return Response.json({ revision: 0 });
      posts.push({ url, body: JSON.parse(String(init.body)) });
      return first.promise;
    });
    const app = await mount();
    await app.ask({ sympathy: 'set', id: 1, key: 'a', value: 1 });
    await app.ask({ sympathy: 'set', id: 2, key: 'b', value: 2 });
    app.unmount();
    first.resolve(Response.json({ revision: 1 }));
    await tick();
    expect(posts).toHaveLength(1);
  });
});
