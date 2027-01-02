// ブラウザの部品を作る・ログインの期限切れに気付く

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

/**
 * ログインの期限が切れると、ログイン画面への移動が返る（`redirect: 'manual'` の要求）。
 * そのときはログイン画面へ移して true
 */
export function loginExpired(response: Response): boolean {
  if (response.type !== 'opaqueredirect') return false;
  // モーダルの枠の中では、画面ごと移る（ログインの画面は、枠に入らない）
  (window.top === null || window.top === window ? location : window.top.location).assign('/admin/login');
  return true;
}
