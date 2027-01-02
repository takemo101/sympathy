// 左右のパネルの幅を、境目のドラッグと矢印キーで変え、このブラウザに残す
import { type CSSProperties, type KeyboardEvent, type PointerEvent, useState } from 'react';
import { cn } from '@/lib/utils';

const MIN = 200;
const MAX = 480;
const STEP = 16;

export function usePanelWidth(key: string, fallback: string) {
  const [width, setWidth] = useState<number | null>(() => {
    const stored = Number(localStorage.getItem(key));
    return stored >= MIN && stored <= MAX ? stored : null;
  });
  const set = (next: number | null) => {
    if (next === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(next));
    setWidth(next);
  };
  const style: CSSProperties = { width: width === null ? fallback : `min(${width}px, 40vw)` };
  return { style, set, width: width ?? undefined };
}

export function ResizeHandle({
  side,
  label,
  set,
  now,
}: {
  now: number | undefined;
  /** パネルが画面のどちら側か。境目は、その内側 */
  side: 'left' | 'right';
  label: string;
  set: (width: number | null) => void;
}) {
  const clamp = (value: number) => Math.round(Math.min(Math.max(value, MIN), MAX));
  const measure = (handle: HTMLElement) => handle.parentElement?.getBoundingClientRect() ?? new DOMRect();
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const box = measure(event.currentTarget);
    set(clamp(side === 'left' ? event.clientX - box.left : box.right - event.clientX));
  };
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Home') set(null);
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const grow = side === 'left' ? 'ArrowRight' : 'ArrowLeft';
      set(clamp(measure(event.currentTarget).width + (event.key === grow ? STEP : -STEP)));
    } else return;
    event.preventDefault();
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: 焦点を受けて幅を変える境目。hr では作れない
    <div
      role="separator"
      aria-orientation="vertical"
      aria-valuemin={MIN}
      aria-valuemax={MAX}
      aria-valuenow={now}
      aria-label={`${label}の幅（左右の矢印で変え、Home で元に戻す）`}
      title="ドラッグで幅を変える。ダブルクリックで元に戻す"
      tabIndex={0}
      className={cn(
        'absolute inset-y-0 z-10 w-2 cursor-col-resize touch-none hover:bg-primary/40 focus-visible:bg-primary/40',
        side === 'left' ? '-right-1' : '-left-1',
      )}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={move}
      onDoubleClick={() => set(null)}
      onKeyDown={key}
    />
  );
}
