// @vitest-environment jsdom
// 端末とメッセージの画面：読み直し、一度だけ見せるキー、本文の表示
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, Outlet } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { machineRoutes } from '@/screens/machines';

const OVERVIEW = {
  overview: { now: 0, machines: [], projects: [], events: [], counts: null, adminKeys: null },
  access: false,
};

let calls: { url: string; method: string }[] = [];

beforeEach(() => {
  calls = [];
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET' });
    const body = init?.method === 'POST' ? { ok: true, name: 'mac', key: 'the-secret-key' } : OVERVIEW;
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function open(path: string) {
  const router = createMemoryRouter([{ element: <Outlet />, children: machineRoutes }], { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

const reads = () => calls.filter((c) => c.url === '/admin/api').length;

describe('端末の一覧', () => {
  it.each([
    ['/admin', 2],
    ['/admin/machines', 1],
  ])('%s を 10 秒開いたあとの読み込みは %i 回（入力中は読み直さない）', async (path, count) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    open(path);
    await screen.findByText('まだ端末がありません。');
    await act(() => vi.advanceTimersByTimeAsync(10_500));
    expect(reads()).toBe(count);
  });

  it('追加した端末のキーは、その場でだけ見せ、URL に残さず、移ると消える', async () => {
    const router = open('/admin/machines');
    fireEvent.change(await screen.findByLabelText('端末の名前'), { target: { value: 'mac' } });
    fireEvent.click(screen.getByRole('button', { name: '端末を追加' }));
    expect(await screen.findByText('the-secret-key')).toBeTruthy();
    expect(JSON.stringify(router.state.location)).not.toContain('the-secret-key');

    await act(() => router.navigate('/admin'));
    await screen.findByText('まだ端末がありません。');
    expect(screen.queryByText('the-secret-key')).toBeNull();
    await act(() => router.navigate(-1));
    expect(screen.queryByText('the-secret-key')).toBeNull();
  });
});
