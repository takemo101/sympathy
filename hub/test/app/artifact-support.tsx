/** @jsxImportSource react */
// アプリの枠（components/artifact-app）を出して、枠からの依頼と本人の操作を再現する
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { vi } from 'vitest';
import type { ArtifactView } from '../../src/api/artifacts.ts';

export type Answer = { sympathy?: string; id?: number; value?: unknown; error?: string | null };

export const view: ArtifactView = {
  artifact: { id: 'a', workspace: 'w', name: '操作盤', version: 1, network: null, updatedAt: 0 },
  versions: [{ version: 1, by: '管理者', at: 0 }],
  members: ['mac/app', 'mac/other'],
  sessions: [],
  session: null,
  version: 1,
};

/** jsdom には `<dialog>` の開閉がない */
export function stubDialog(): void {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
}

export const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

export async function mount(data: ArtifactView = view) {
  // 確認の決まり（1 つずつ・取り消しの後の間）はモジュールが持つので、テストごとに読み直す
  const { ArtifactFrame } = await import('../../src/app/components/artifact-app.tsx');
  const shown = render(<ArtifactFrame data={data} />);
  await tick();
  const frame = () => shown.container.querySelector('iframe') as HTMLIFrameElement;
  const window_ = frame().contentWindow as Window;
  const answers: Answer[] = [];
  window_.postMessage = ((message: Answer) => void answers.push(message)) as Window['postMessage'];
  const ask = async (message: object) => {
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', { source: window_, data: message }));
      await vi.advanceTimersByTimeAsync(0);
    });
  };
  const dialog = () => document.querySelector<HTMLDialogElement>('dialog');
  const button = (name: string) =>
    [...(dialog()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === name) as HTMLButtonElement;
  const press = async (name: string, detail = 1) => {
    fireEvent.click(button(name), { detail });
    await tick();
  };
  const result = (id: number) => answers.find((a) => a.sympathy === 'result' && a.id === id);
  return { ...shown, frame, answers, ask, dialog, button, press, result };
}

export function teardown(): void {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
}
