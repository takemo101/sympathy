// ブラウザの部品を作る・知らせを出す

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== '') node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** 知らせの欄に出す。空なら、欄ごと隠す */
export function say(note: HTMLElement, text: string): void {
  note.textContent = text;
  note.hidden = text === '';
}
