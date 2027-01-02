// ファイル（`data-view`）と、会話から開くアーティファクト（`data-app`）を、画面を移らずに大きなモーダルで開く。
// 中身は、その画面の埋め込み用の表示（`?embed=1`）の枠。修飾キーや中クリックは、これまで通り新しいタブ
import { el } from './dom.ts';

function button(text: string, attributes: Record<string, string>): HTMLAnchorElement {
  const link = el('a', 'button quiet sm', text);
  for (const [name, value] of Object.entries(attributes)) link.setAttribute(name, value);
  return link;
}

function open(link: HTMLAnchorElement): void {
  const app = link.dataset.app;
  const name = app ?? link.dataset.view ?? '';
  const path = link.pathname;
  const dialog = el('dialog', 'modal viewer');
  dialog.setAttribute('aria-label', name);
  const header = el('header', '');
  const close = el('button', 'close square', '×');
  close.type = 'button';
  close.setAttribute('aria-label', '閉じる');
  close.addEventListener('click', () => dialog.close());
  header.append(el('h2', '', name));
  // 本物の確認の画面（アプリの枠の中に重なる）が出ている間だけ、アプリが描けないこの見出しを変える。
  // アプリが描いた偽の確認では、変わらない
  if (app !== undefined) header.append(el('p', 'confirm-mark', 'sympathy の確認を表示中'));
  // 版の切り替え・外部通信の許可・削除は、アーティファクトのページにある
  if (app !== undefined) header.append(button('ページで開く', { href: path }));
  else {
    header.append(button('ダウンロード', { href: path.replace(/\/view$/, ''), download: name }));
    // 枠の中の PDF は、1 ページ目しか出ないブラウザがある（iPhone の Safari）
    if (/\.pdf$/i.test(name))
      header.append(button('新しいタブで開く', { href: path, target: '_blank', rel: 'noopener' }));
  }
  header.append(close);
  const frame = el('iframe', '');
  frame.title = name;
  frame.src = `${path}?embed=1`;
  // 中にフォーカスがあるときの Esc は、外に届かない
  frame.addEventListener('load', () => {
    const inner = frame.contentDocument;
    inner?.addEventListener(
      'toggle',
      () => dialog.classList.toggle('confirming', inner.querySelector(':popover-open') !== null),
      true,
    );
    frame.contentWindow?.addEventListener('keydown', (event) => {
      // 中で確認の画面を開いているときの Esc は、その画面を閉じるだけ
      if (event.key === 'Escape' && frame.contentDocument?.querySelector(':popover-open') === null) dialog.close();
    });
  });
  // 外側を押して閉じるのは、ファイルだけ（アプリは、入力が消える）
  if (app === undefined) {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  }
  // 閉じたら消す（映像や音声、アプリの読み直しを止める）
  dialog.addEventListener('close', () => dialog.remove());
  dialog.append(header, frame);
  document.body.append(dialog);
  dialog.showModal();
}

document.addEventListener('click', (event) => {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = (event.target as Element).closest<HTMLAnchorElement>('a[data-view], a[data-app]');
  if (link === null) return;
  event.preventDefault();
  open(link);
});
