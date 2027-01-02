// アプリが頼む操作の確認（F25・F31）の決まり。枠の外の画面で内容を見せて、本人が押すまで行わない。
// 一度に出す確認は 1 つ。画面は components/artifact-confirm.tsx
import type { ReactNode } from 'react';

/** 開いた直後の押し間違いを防ぐ */
export const ARM_MS = 800;
/** 取り消した直後に、また出させない */
const QUIET_MS = 3000;
export const UNAVAILABLE = 'この画面では使えません';

export interface Ask {
  readonly title: string;
  /** 押すボタンの文 */
  readonly label: string;
  /** 確認する中身。`data-read` の欄は、末尾まで見るまで押せない。入力欄は、`run` が読む */
  readonly body: ReactNode;
  /** 本人が押した時に、その場で呼ぶ（新しいタブを開ける）。投げた理由は、確認の画面に出して残す */
  readonly run: (root: HTMLElement) => Promise<void>;
}

/** 本人が押して `run` が終われば true。取り消されたら false */
export type Confirm = (ask: Ask) => Promise<boolean>;

/** 出している確認 */
export interface Asking {
  readonly ask: Ask;
  readonly finish: (confirmed: boolean) => void;
}

let busy = false;
let quietUntil = 0;

/**
 * このアプリの枠を含まない画面（許可や削除の確認など）が開いている。この画面の部品の印（`data-slot`）だけを見る：
 * 本文の HTML は `data-*` を持てないので、偽って止められない。右のパネル（sheet）は、開いていてもよい
 */
const otherDialog = (host: Element): boolean =>
  [...document.querySelectorAll('[data-slot="dialog-content"], [data-slot="alert-dialog-content"], dialog[open]')].some(
    (dialog) => !dialog.contains(host),
  );

/**
 * 確認を 1 つ始める。`show` が画面に出す（null で消す）。`abandon` は、画面ごと離れた時の後始末（断ったら null）
 */
export function startConfirm(
  host: Element | null,
  ask: Ask,
  show: (asking: Asking | null) => void,
): { done: Promise<boolean>; abandon: (() => void) | null } {
  const refused = (reason: string) => ({ done: Promise.reject(new Error(reason)), abandon: null });
  if (host === null || !host.isConnected) return refused(UNAVAILABLE);
  // 開いている画面を、アプリが差し替えない
  if (busy || otherDialog(host)) return refused('別の確認を表示中です');
  if (Date.now() < quietUntil) return refused('取り消されました。少し待ってからやり直してください');
  busy = true;
  let over = false;
  const done = Promise.withResolvers<boolean>();
  const end = (confirmed: boolean): boolean => {
    if (over) return false;
    over = true;
    busy = false;
    show(null);
    done.resolve(confirmed);
    return true;
  };
  show({
    ask,
    finish: (confirmed) => {
      if (end(confirmed) && !confirmed) quietUntil = Date.now() + QUIET_MS;
    },
  });
  return { done: done.promise, abandon: () => void end(false) };
}
