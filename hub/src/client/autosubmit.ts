// 選んだらすぐ保存する欄（`form[data-autosubmit]`）。保存のボタンは、スクリプトがないときのためのもの
export function autosubmit(): void {
  for (const form of document.querySelectorAll<HTMLFormElement>('form[data-autosubmit]')) {
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (button !== null) button.hidden = true;
    form.addEventListener('change', () => form.requestSubmit());
  }
}
