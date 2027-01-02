// ファイルのリンク（`data-view`）を、画面を移らずに大きなモーダルで開く。
// 修飾キーや中クリックは、これまで通り新しいタブ
import { el } from './dom.ts';

function button(text: string, attributes: Record<string, string>): HTMLAnchorElement {
  const link = el('a', 'button quiet sm', text);
  for (const [name, value] of Object.entries(attributes)) link.setAttribute(name, value);
  return link;
}

function open(link: HTMLAnchorElement): void {
  const name = link.dataset.view ?? '';
  const view = link.pathname;
  const dialog = el('dialog', 'modal viewer');
  dialog.setAttribute('aria-label', name);
  const header = el('header', '');
  const close = el('button', 'close square', '×');
  close.type = 'button';
  close.setAttribute('aria-label', '閉じる');
  close.addEventListener('click', () => dialog.close());
  header.append(el('h2', '', name), button('ダウンロード', { href: view.replace(/\/view$/, ''), download: name }));
  // 枠の中の PDF は、1 ページ目しか出ないブラウザがある（iPhone の Safari）
  if (/\.pdf$/i.test(name))
    header.append(button('新しいタブで開く', { href: view, target: '_blank', rel: 'noopener' }));
  header.append(close);
  const frame = el('iframe', '');
  frame.title = name;
  frame.src = `${view}?embed=1`;
  // 中にフォーカスがあるときの Esc は、外に届かない
  frame.addEventListener('load', () => {
    frame.contentWindow?.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') dialog.close();
    });
  });
  // 外側を押して閉じる
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  // 閉じたら消す（映像や音声を止める）
  dialog.addEventListener('close', () => dialog.remove());
  dialog.append(header, frame);
  document.body.append(dialog);
  dialog.showModal();
}

document.addEventListener('click', (event) => {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = (event.target as Element).closest<HTMLAnchorElement>('a[data-view]');
  if (link === null) return;
  event.preventDefault();
  open(link);
});
