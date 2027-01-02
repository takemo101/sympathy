/** @jsxImportSource react */
// 会話の画面のテストで使う、画面の値と、ハブの代わりの `fetch`
import { act, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { vi } from 'vitest';
import type { ChatMember, ChatThread, ShownMessage } from '../../src/hub-types.ts';

export const member = (address: string, over: Partial<ChatMember> = {}): ChatMember => ({
  address,
  link: 'online',
  busy: false,
  error: null,
  description: '',
  access: 'write',
  rules: { role: '', readOnly: false, attach: true, model: '', effort: '' },
  mine: true,
  ownerName: '管理者',
  ...over,
});

const address = (value: string) => {
  const [machine = '', project = ''] = value.split('/');
  return value === '@owner' ? { machine: '', project: '@owner' } : { machine, project };
};

export const message = (id: string, from: string, to: string, over: Partial<ShownMessage> = {}): ShownMessage => ({
  id,
  kind: from === '@owner' ? 'request' : 'reply',
  from: address(from),
  to: address(to),
  replyTo: null,
  ok: true,
  body: `body of ${id}`,
  hop: 0,
  root: id,
  state: 'done',
  createdAt: Date.UTC(2027, 0, 2, 3, 4),
  session: 's',
  cause: null,
  files: [],
  person: '',
  fromLabel: from === '@owner' ? 'あなた' : from,
  toLabel: to === '@owner' ? 'あなた' : to,
  mine: from === '@owner',
  later: false,
  ...over,
});

export const thread = (over: Partial<ChatThread> = {}): ChatThread => ({
  session: { id: 's', title: '返金', talk: false },
  messages: [],
  pending: [],
  models: {},
  files: [],
  shared: [],
  older: false,
  ...over,
});

export interface Sent {
  readonly url: string;
  readonly body: FormData | URLSearchParams | Blob | undefined;
}

/**
 * ハブの代わり。`values` は GET の値（後から差し替えられる）。POST は `sent` に控え、
 * `answers` に path があればその応答、なければ完了
 */
export function fakeHub(values: Record<string, unknown> = {}) {
  const sent: Sent[] = [];
  const answers: Record<string, { status: number; value: unknown }> = {};
  const reply = (status: number, value: unknown) => ({
    ok: status < 400,
    status,
    type: 'basic',
    json: async () => value,
  });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return url in values ? reply(200, values[url]) : reply(404, { error: 'none' });
    sent.push({ url, body: init.body as Sent['body'] });
    const answer = answers[url.split('?')[0] ?? url];
    return answer === undefined ? reply(200, { ok: true }) : reply(answer.status, answer.value);
  });
  return { values, sent, answers };
}

/** jsdom にない、画面が使うもの */
export function stubBrowser(wide = false): void {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: wide && query.includes('min-width'),
    addEventListener() {},
    removeEventListener() {},
  }));
  Element.prototype.scrollIntoView = () => {};
}

export const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

export async function mount(element: ReactNode) {
  const router = createMemoryRouter([{ path: '*', element }]);
  const shown = render(<RouterProvider router={router} />);
  await tick();
  return shown;
}
