// 押すと `text()` をクリップボードに写すボタン
import { el } from './dom.ts';

export function copyButton(text: () => string): HTMLButtonElement {
  const button = el('button', 'copy', 'コピー');
  button.type = 'button';
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text());
      button.textContent = 'コピーしました';
    } catch {
      button.textContent = 'コピーできません';
    }
    setTimeout(() => {
      button.textContent = 'コピー';
    }, 2000);
  });
  return button;
}
