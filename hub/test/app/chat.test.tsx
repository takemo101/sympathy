// @vitest-environment jsdom
/** @jsxImportSource react */
// 会話の画面：読み直しと末尾への追従、送信、発言の表示と中止
import { cleanup, fireEvent, render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Composer } from '../../src/app/components/chat/composer.tsx';
import { PendingList, Timeline } from '../../src/app/components/chat/timeline.tsx';
import { AppLayout } from '../../src/app/components/layout.tsx';
import { chatRoutes } from '../../src/app/screens/chat.tsx';
import type { ChatLiveView, ChatView, Pending } from '../../src/hub-types.ts';
import { fakeHub, member, message, mount, stubBrowser, thread, tick } from './chat-fixtures.tsx';

const PATH = '/admin/chat/w/s';
const API = '/admin/api/chat/w/s';
const KEY = `sympathy:compose:${PATH}`;

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  localStorage.clear();
  stubBrowser(true);
});

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const button = (root: ParentNode, name: string) =>
  [...root.querySelectorAll('button')].find(
    (b) => b.textContent === name || b.getAttribute('aria-label') === name,
  ) as HTMLButtonElement;

describe('セッションの画面', () => {
  const long = `相談\n${'x'.repeat(700)}`;
  const first = message('m1', 'mac/app', 'pc/lib', { body: long });
  const view: ChatView = {
    workspaces: [{ id: 'w', name: '決済', instructions: '' }],
    current: {
      workspace: { id: 'w', name: '決済', instructions: '' },
      members: [member('mac/app')],
      registered: [],
      sessions: [{ id: 's', title: '返金', talk: false }],
      thread: thread({ messages: [first] }),
      options: {},
      artifacts: [],
      impact: { messages: 1, open: 0, files: 0 },
    },
  };
  const nav = {
    nav: { workspaces: [{ id: 'w', name: '決済', instructions: '', sessions: view.current?.sessions }], machines: [] },
    viewer: { admin: true, team: false, email: null },
  };
  const live = (over: Partial<ChatLiveView> = {}): ChatLiveView => ({
    machines: [],
    members: [member('mac/app')],
    thread: thread({ messages: [first] }),
    ...over,
  });

  async function open() {
    const hub = fakeHub({ '/admin/api/nav': nav, [API]: view, [`${API}/live`]: live() });
    const router = createMemoryRouter(
      [
        {
          loader: async () => (await fetch('/admin/api/nav')).json(),
          element: <AppLayout />,
          hydrateFallbackElement: <div />,
          children: chatRoutes,
        },
      ],
      { initialEntries: [PATH] },
    );
    const shown = render(<RouterProvider router={router} />);
    await tick();
    const log = shown.container.querySelector('[data-testid="chat-log"]') as HTMLDivElement;
    const input = shown.container.querySelector('textarea') as HTMLTextAreaElement;
    const entries = () => [...log.querySelectorAll('li[data-id]')].map((li) => li.getAttribute('data-id'));
    return { ...shown, hub, log, input, entries };
  }

  it('読み直しで発言が増えても、打ちかけと開いた状態は保ち、上を読んでいれば「最新へ」で数える', async () => {
    const { hub, container, log, input, entries } = await open();
    expect(entries()).toEqual(['m1']);
    const details = log.querySelector('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    details.open = true;
    fireEvent.input(input, { target: { value: '書きかけ' } });
    const scrolled: ScrollToOptions[] = [];
    Object.defineProperties(log, {
      scrollHeight: { value: 1000, configurable: true },
      clientHeight: { value: 300, configurable: true },
    });
    log.scrollTo = ((options: ScrollToOptions) => void scrolled.push(options)) as typeof log.scrollTo;
    log.scrollTop = 100;
    fireEvent.scroll(log);
    expect(button(container, '最新へ')).toBeDefined();

    hub.values[`${API}/live`] = live({
      thread: thread({ messages: [first, message('m2', 'mac/app', '@owner'), message('m3', 'mac/app', '@owner')] }),
    });
    await tick(5000);
    expect(entries()).toEqual(['m1', 'm2', 'm3']);
    expect(log.scrollTop).toBe(100);
    expect(input.value).toBe('書きかけ');
    expect(log.querySelector('details')?.open).toBe(true);
    fireEvent.click(button(container, '新しい発言 2 件'));
    expect(scrolled).toEqual([{ top: 1000, behavior: 'smooth' }]);
  });

  it('処理中は 2.5 秒ごとに読み直し、通信に失敗しても次の回で取り直す', async () => {
    const { hub, entries, container } = await open();
    const running: Pending = { id: 'p', address: 'mac/app', phase: 'running', activity: 'execute', seconds: 1 };
    hub.values[`${API}/live`] = live({ thread: thread({ messages: [first], pending: [running] }) });
    await tick(5000);
    expect(container.textContent).toContain('コマンドを実行しています');
    delete hub.values[`${API}/live`];
    await tick(2500);
    hub.values[`${API}/live`] = live({ thread: thread({ messages: [first, message('m2', 'mac/app', '@owner')] }) });
    await tick(2500);
    expect(entries()).toEqual(['m1', 'm2']);
  });

  it('やりとりは、まとめて開く・畳む', async () => {
    const { container, log } = await open();
    const fold = button(container, 'やりとりを畳む・開く');
    fireEvent.click(fold);
    expect(log.querySelector('details')?.open).toBe(true);
    fireEvent.click(fold);
    expect(log.querySelector('details')?.open).toBe(false);
  });

  it('端末どうしの会話の切り替えは、押すと送る', async () => {
    const { hub, container } = await open();
    fireEvent.click(container.querySelector('[role="switch"]') as Element);
    await tick();
    expect(hub.sent.map((s) => [s.url, String(s.body)])).toEqual([[`${API}/talk`, 'talk=on']]);
  });
});

describe('送信', () => {
  const members = [member('mac/app'), member('pc/lib')];

  async function open(joined = members) {
    const hub = fakeHub();
    const { container } = await mount(<Composer path={PATH} members={joined} shared={[]} working={new Set()} />);
    const body = container.querySelector('textarea') as HTMLTextAreaElement;
    const box = (address: string) => container.querySelector(`input[value="${address}"]`) as HTMLInputElement;
    const type = (text: string) => fireEvent.input(body, { target: { value: text } });
    const enter = () => fireEvent.keyDown(body, { key: 'Enter', ctrlKey: true });
    return { hub, container, body, box, type, enter };
  }
  const form = (body: unknown) => [...(body as FormData).entries()];

  it('⌘/Ctrl + Enter は、宛先があるときだけ、一度だけ送る', async () => {
    const { hub, body, box, type, enter } = await open();
    type('お願い');
    enter();
    await tick();
    expect(hub.sent).toEqual([]);
    fireEvent.click(box('mac/app'));
    enter();
    enter();
    await tick();
    expect(hub.sent.map((s) => s.url)).toEqual([API]);
    expect(body.value).toBe('');
  });

  it('送れたら打ちかけを捨て、本文のメンションで付いた宛先は引き継がない', async () => {
    const { hub, container, box, type, enter, body } = await open();
    fireEvent.click(box('mac/app'));
    type('@pc/lib 見て');
    fireEvent.click(container.querySelector('input[name="later"]') as Element);
    expect(sessionStorage.getItem(KEY)).not.toBeNull();
    enter();
    await tick();
    expect(form(hub.sent[0]?.body)).toEqual([
      ['to', 'mac/app'],
      ['to', 'pc/lib'],
      ['body', '@pc/lib 見て'],
      ['later', 'on'],
    ]);
    expect(body.value).toBe('');
    expect([box('mac/app').checked, box('pc/lib').checked]).toEqual([true, false]);
    expect((container.querySelector('input[name="later"]') as HTMLInputElement).checked).toBe(false);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('添付は先に上げてから ID で送り、断られたら理由を出して、本文・宛先・添付を残す', async () => {
    const { hub, container, box, type, enter, body } = await open();
    hub.answers['/admin/files'] = { status: 200, value: { id: 'up1' } };
    hub.answers[API] = { status: 400, value: { error: '未完了が多すぎます' } };
    fireEvent.click(box('mac/app'));
    fireEvent.paste(body, { clipboardData: { files: [new File(['x'], 'a.txt')] } });
    type('残す本文');
    enter();
    await tick();
    expect(hub.sent.map((s) => s.url)).toEqual(['/admin/files?name=a.txt', API]);
    expect(form(hub.sent[1]?.body)).toContainEqual(['file', 'up1']);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('未完了が多すぎます');
    expect(body.value).toBe('残す本文');
    expect(box('mac/app').checked).toBe(true);
    expect(container.textContent).toContain('a.txt');

    // もう一度送るときは、上げ直さない
    delete hub.answers[API];
    enter();
    await tick();
    expect(hub.sent.map((s) => s.url).slice(2)).toEqual([API]);
    expect(body.value).toBe('');
  });

  it('アップロードを断られたら、指示は送らない', async () => {
    const { hub, container, box, type, enter, body } = await open();
    hub.answers['/admin/files'] = { status: 400, value: { message: '容量がいっぱいです' } };
    fireEvent.click(box('mac/app'));
    fireEvent.paste(body, { clipboardData: { files: [new File(['x'], 'a.txt')] } });
    type('本文');
    enter();
    await tick();
    expect(hub.sent.map((s) => s.url)).toEqual(['/admin/files?name=a.txt']);
    expect(container.textContent).toContain('a.txt：容量がいっぱいです');
    expect(body.value).toBe('本文');
  });
});

describe('発言と処理中の表示', () => {
  it('同じ指示は 1 つにまとめ、名前の HTML は文字のまま出す', async () => {
    const { container } = await mount(
      <Timeline
        thread={thread({
          messages: [
            message('a', '@owner', 'mac/app', { body: 'both', root: 'a', state: 'queued', toLabel: 'mac/app' }),
            message('b', '@owner', 'pc/lib', {
              body: 'both',
              root: 'a',
              toLabel: '<img src=x>',
              later: true,
              state: 'queued',
            }),
            message('c', 'mac/app', '@owner', { ok: false, fromLabel: '<i>n</i>' }),
          ],
        })}
      />,
    );
    const entries = [...container.querySelectorAll('li[data-id]')];
    expect(entries.map((li) => li.getAttribute('data-tone'))).toEqual(['mine', 'answer']);
    expect(entries[0]?.textContent).toContain('→ mac/app 待機中');
    expect(entries[0]?.textContent).toContain('→ <img src=x> 受信箱');
    expect(entries[1]?.textContent).toContain('失敗');
    expect(container.querySelector('img, i:not([aria-hidden])')).toBeNull();
    expect(container.textContent).toContain('1月2日（土）');
  });

  it('経過時間は読み直しを待たずに進み、状態の文を出して、止める・取り消すを送る', async () => {
    const hub = fakeHub();
    const items: Pending[] = [
      { id: 'p1', address: 'mac/app', phase: 'running', activity: null, seconds: 59 },
      { id: 'p2', address: 'pc/lib', phase: 'interrupted', activity: null, seconds: null },
      { id: 'p3', address: 'pc/doc', phase: 'held', activity: null, seconds: null },
    ];
    const { container } = await mount(<PendingList session={PATH} items={items} />);
    await tick(2000);
    expect(container.querySelector('time')?.textContent).toBe('1:01');
    expect(container.textContent).toContain('処理中に切断しました。再接続を待っています');
    const row = (address: string) => container.querySelector(`li[data-address="${address}"]`) as Element;
    expect(button(row('pc/doc'), '取り消す')).toBeDefined();
    fireEvent.click(button(row('mac/app'), '止める'));
    await tick();
    expect(hub.sent.map((s) => [s.url, String(s.body)])).toEqual([[`${API}/stop`, 'id=p1']]);
  });
});
