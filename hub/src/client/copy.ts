export function copyButton(text: () => string): HTMLButtonElement {
  const button = document.createElement('button');
  button.className = 'copy';
  button.textContent = 'コピー';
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
