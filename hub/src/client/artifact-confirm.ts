// アプリが頼む操作の確認（F25・F31）。枠の外のこの画面で内容を見せて、本人が押すまで行わない。
// 一度に出す確認は 1 つ。アプリの枠は、この画面の部品に触れられない
import { reasonOf } from './admin-fetch.ts';

/** 開いた直後の押し間違いを防ぐ */
const ARM_MS = 800;
/** 取り消した直後に、また出させない */
const QUIET_MS = 3000;
const UNAVAILABLE = 'この画面では使えません';

let busy = false;
let quietUntil = 0;

/** 確認の画面で見せる大きさ */
export const kilobytes = (blob: Blob): string => `${Math.ceil(blob.size / 1024).toLocaleString()} KB`;

export function part<T extends Element>(root: Element, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (found === null) throw new Error(UNAVAILABLE);
  return found;
}

/**
 * 会話の画面のモーダル（client/viewer-modal.ts）の中では、確認がアプリの枠に重なるので、アプリが描けない
 * 外の見出しを変える。開く側で付ける：外が読み込みを待って見張ると、その前に開いた確認に印が付かない
 */
const outerModal = (): Element | null => window.frameElement?.closest('dialog.viewer') ?? null;
const outside = (confirming: boolean): void => {
  outerModal()?.classList.toggle('confirming', confirming);
};

/**
 * 確認の画面を開き、本人が押して `run` が終われば true。取り消されたら false。
 * 押せるのは、開いてから手を止めて少し経ち、`read` の欄があれば末尾まで見た後だけ
 */
export function confirm(
  id: string,
  fill: (dialog: HTMLElement) => void,
  run: (dialog: HTMLElement) => Promise<void>,
): Promise<boolean> {
  const dialog = document.getElementById(id);
  if (dialog === null) return Promise.reject(new Error(UNAVAILABLE));
  // モーダル用の表示は、外に印を付けられないなら確認を出さない（直に開くと、アプリの偽物と区別できない）
  if (document.querySelector('.embed') !== null && outerModal() === null) {
    return Promise.reject(new Error(UNAVAILABLE));
  }
  // 開いている画面（許可や削除の確認など）を、アプリが差し替えない
  if (busy || document.querySelector(':popover-open') !== null) {
    return Promise.reject(new Error('別の確認を表示中です'));
  }
  if (Date.now() < quietUntil) return Promise.reject(new Error('取り消されました。少し待ってからやり直してください'));
  busy = true;
  fill(dialog);
  const button = part<HTMLButtonElement>(dialog, '[data-confirm]');
  const failed = dialog.querySelector<HTMLElement>('[data-failed]');
  if (failed !== null) failed.textContent = '';
  const done = Promise.withResolvers<boolean>();
  const listeners = new AbortController();
  const { signal } = listeners;
  let armed = false;
  let read = true;
  let running = false;
  let confirmed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  // 無効にせず印だけにする：押し続けている間の押下も受け取って、数え直す
  const mark = (): void => button.setAttribute('aria-disabled', String(!armed || !read || running));
  const arm = (): void => {
    armed = false;
    mark();
    clearTimeout(timer);
    timer = setTimeout(() => {
      armed = true;
      mark();
    }, ARM_MS);
  };
  const disarmed = (): void => {
    if (!armed) arm();
  };
  const finish = (): void => {
    busy = false;
    outside(false);
    if (!confirmed) quietUntil = Date.now() + QUIET_MS;
    clearTimeout(timer);
    listeners.abort();
    done.resolve(confirmed);
  };

  dialog.addEventListener(
    'toggle',
    (event) => {
      if ((event as ToggleEvent).newState !== 'closed') return;
      outside(false);
      // 送っている途中で閉じても、結果が出るまで次の確認を出さない
      if (!running) finish();
    },
    { signal },
  );
  document.addEventListener('pointerdown', disarmed, { signal, capture: true });
  document.addEventListener('keydown', disarmed, { signal, capture: true });
  button.addEventListener(
    'click',
    async (event) => {
      // 連打の 2 回目以降は、確かめた操作ではない
      if (!armed || !read || running || event.detail > 1) return;
      running = true;
      mark();
      try {
        await run(dialog);
        confirmed = true;
      } catch (e) {
        if (failed !== null) failed.textContent = reasonOf(e);
      }
      running = false;
      // 閉じられていれば、ここで終える。開いていれば、成功なら閉じ、失敗なら直せるように残す
      if (!dialog.matches(':popover-open')) finish();
      else if (confirmed) dialog.hidePopover();
      else mark();
    },
    { signal },
  );

  outside(true);
  dialog.showPopover();
  const text = dialog.querySelector<HTMLElement>('[data-read]');
  if (text !== null) {
    const seen = (): boolean => text.scrollTop + text.clientHeight >= text.scrollHeight - 4;
    text.scrollTop = 0;
    read = seen();
    text.addEventListener(
      'scroll',
      () => {
        if (seen()) read = true;
        mark();
      },
      { signal },
    );
  }
  arm();
  return done.promise;
}
