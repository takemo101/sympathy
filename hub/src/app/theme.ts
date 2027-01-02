// 配色（ライト・ダーク・システム）。このブラウザに残し、描く前に当てる。
// `<head>` の同期のスクリプトとして読むので、import と export を持たせない
(() => {
  const KEY = 'sympathy:theme';
  const root = document.documentElement;

  const saved = (): 'light' | 'dark' | 'system' => {
    const value = localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  };

  const apply = () => {
    const theme = saved();
    if (theme === 'system') delete root.dataset.theme;
    else root.dataset.theme = theme;
    // 画面の切り替えボタンが、選びを読む
    root.dataset.themeChoice = theme;
  };

  /** 描いた図のように、CSS だけでは変わらないものに知らせる */
  const changed = () => {
    apply();
    dispatchEvent(new Event('sympathy:theme'));
  };

  apply();
  document.addEventListener('click', (event) => {
    const theme =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-theme-set]')?.dataset.themeSet
        : undefined;
    if (theme === undefined) return;
    if (theme === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
    changed();
  });
  // 別のタブで変えたものにも合わせる
  addEventListener('storage', (event) => {
    if (event.key === KEY) changed();
  });
})();
