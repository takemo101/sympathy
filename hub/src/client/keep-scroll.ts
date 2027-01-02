// 同じ画面の読み直し（設定を変えた後の移動・自動の更新）で、パネルと本文のスクロールが先頭へ戻らないようにする。
// 会話の本文は、末尾に付いていくので対象にしない（client/chat-log.ts）

export {};

const KEY = 'sympathy:scroll';
const BOXES = ['.side-scroll', '#detail', '.main > .scroll:not(.chat-log)'];
const here = (): string => location.pathname + location.search;

addEventListener('pagehide', () => {
  const tops = BOXES.map((box) => document.querySelector(box)?.scrollTop ?? 0);
  sessionStorage.setItem(KEY, JSON.stringify({ at: here(), tops }));
});

const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { at: string; tops: number[] } | null;
if (saved !== null && saved.at === here()) {
  const restore = (): void => {
    for (const [i, box] of BOXES.entries()) {
      const found = document.querySelector(box);
      const top = saved.tops[i] ?? 0;
      if (found !== null && top > 0) found.scrollTop = top;
    }
  };
  restore();
  // 狭い画面の右のパネルは、読み終わりに開き直される（client/side.ts）
  addEventListener('DOMContentLoaded', restore);
}
