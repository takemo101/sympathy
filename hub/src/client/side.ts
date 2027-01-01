// 左のメニューと右のパネル：幅を境目のドラッグと矢印キーで変え、このブラウザに残す。
// 狭い画面ではどちらもサイドピーク（画面を操作したまま、端から出して見る）。
// 描く前に幅を当てるので、`<head>` の同期のスクリプトとして読む（import と export を持たせない）
(() => {
  const MIN = 200;
  const MAX = 480;
  const STEP = 16;
  /** 右のパネルを開いたままにする画面。設定を変えて読み直しても、閉じない（左は移動先なので閉じる） */
  const PEEK = 'sympathy:peek';
  /** `grow` は、幅が増える矢印キー */
  const PANELS = [
    { id: 'side', key: 'sympathy:side', variable: '--side', grow: 'ArrowRight', label: 'メニュー' },
    { id: 'detail', key: 'sympathy:detail', variable: '--detail', grow: 'ArrowLeft', label: 'パネル' },
  ] as const;
  type Panel = (typeof PANELS)[number];
  const root = document.documentElement;

  const apply = (panel: Panel, width: number | null) => {
    if (width === null) root.style.removeProperty(panel.variable);
    else root.style.setProperty(panel.variable, `${width}px`);
  };
  for (const panel of PANELS) {
    const stored = Number(localStorage.getItem(panel.key));
    if (stored >= MIN && stored <= MAX) apply(panel, stored);
  }

  function resizable(app: Element, box: HTMLElement, panel: Panel): void {
    const handle = document.createElement('div');
    handle.className = `resizer resize-${panel.id}`;
    handle.tabIndex = 0;
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'vertical');
    handle.setAttribute('aria-controls', panel.id);
    handle.setAttribute('aria-label', `${panel.label}の幅（左右の矢印で変え、Home で元に戻す）`);
    handle.setAttribute('aria-valuemin', String(MIN));
    handle.setAttribute('aria-valuemax', String(MAX));
    handle.title = 'ドラッグで幅を変える。ダブルクリックで元に戻す';
    // パネルと一緒に最前面へ出るように、中に置く
    box.prepend(handle);

    const announce = () => handle.setAttribute('aria-valuenow', String(Math.round(box.offsetWidth)));
    const set = (width: number) => {
      apply(panel, Math.round(Math.min(Math.max(width, MIN), MAX)));
      announce();
    };
    // 画面が狭くて実際の幅が抑えられていても、選んだ値を残す
    const save = () => {
      const chosen = Number.parseInt(root.style.getPropertyValue(panel.variable), 10);
      if (Number.isNaN(chosen)) localStorage.removeItem(panel.key);
      else localStorage.setItem(panel.key, String(chosen));
    };
    const reset = () => {
      apply(panel, null);
      save();
      announce();
    };

    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);
      app.classList.add('resizing');
    });
    handle.addEventListener('pointermove', (event) => {
      if (!handle.hasPointerCapture(event.pointerId)) return;
      const { left, right } = app.getBoundingClientRect();
      set(panel.id === 'side' ? event.clientX - left : right - event.clientX);
    });
    handle.addEventListener('lostpointercapture', () => {
      app.classList.remove('resizing');
      save();
    });
    handle.addEventListener('dblclick', reset);
    handle.addEventListener('keydown', (event) => {
      if (event.key === 'Home') reset();
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        set(box.offsetWidth + (event.key === panel.grow ? STEP : -STEP));
        save();
      } else return;
      event.preventDefault();
    });
    announce();
  }

  /** サイドピークは、外を押しても閉じない。閉じるのは ×・ボタン・Escape。同時に出すのは片方 */
  function peek(boxes: readonly HTMLElement[]): void {
    const wide = matchMedia('(min-width: 75rem)');
    const isOpen = (box: HTMLElement) => box.matches(':popover-open');
    let restoring = false;
    for (const box of boxes) {
      box.addEventListener('beforetoggle', (event) => {
        const opening = (event as ToggleEvent).newState === 'open';
        // 読み直しで開き直すときは、滑り込ませない
        box.classList.toggle('slide', opening && !restoring);
        if (opening) for (const other of boxes) if (other !== box && isOpen(other)) other.hidePopover();
      });
      if (box.id !== 'detail') continue;
      box.addEventListener('toggle', (event) => {
        if ((event as ToggleEvent).newState === 'open') sessionStorage.setItem(PEEK, location.pathname);
        else sessionStorage.removeItem(PEEK);
      });
      if (!wide.matches && sessionStorage.getItem(PEEK) === location.pathname) {
        restoring = true;
        box.showPopover();
        restoring = false;
      }
    }
    // 広げると常設の列になるので、最前面からは下ろす
    wide.addEventListener('change', () => {
      if (wide.matches) for (const box of boxes) if (isOpen(box)) box.hidePopover();
    });
    addEventListener(
      'keydown',
      (event) => {
        const open = boxes.find(isOpen);
        // 上にモーダルがあれば、そちらが先に閉じる。メンションの候補も同じ
        if (event.key !== 'Escape' || event.defaultPrevented || open === undefined) return;
        if (document.querySelector('[popover="auto"]:popover-open, .mentions:not([hidden])') !== null) return;
        open.hidePopover();
      },
      { capture: true },
    );
  }

  addEventListener('DOMContentLoaded', () => {
    const app = document.querySelector('.app');
    if (app === null) return;
    const boxes: HTMLElement[] = [];
    for (const panel of PANELS) {
      const box = document.getElementById(panel.id);
      if (box === null) continue;
      resizable(app, box, panel);
      boxes.push(box);
    }
    peek(boxes);
  });
})();
