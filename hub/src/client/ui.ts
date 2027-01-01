// `data-copy` を付けた `<pre>` に、コピーのボタンを足す（機械を追加した画面）
import { autosubmit } from './autosubmit.ts';
import { copyButton } from './copy.ts';
import { sharedUpload } from './shared-upload.ts';

autosubmit();
sharedUpload();

// 表の行のどこを押しても開く（中のリンクやボタンと、文字の選択はそのまま）
for (const row of document.querySelectorAll<HTMLTableRowElement>('tr[data-href]')) {
  row.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('a,button') !== null) return;
    if (window.getSelection()?.isCollapsed === false) return;
    location.assign(row.dataset.href ?? '');
  });
}

for (const pre of document.querySelectorAll('pre[data-copy]')) {
  const box = document.createElement('div');
  box.className = 'codebox';
  pre.replaceWith(box);
  box.append(
    copyButton(() => pre.textContent ?? ''),
    pre,
  );
}
