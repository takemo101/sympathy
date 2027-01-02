// アプリが頼む操作（F25）：エージェントへの送信・ファイルの保存・リンクを開く。どれも、本人が確かめてから行う
// （確認の仕組みは artifact-confirm.ts）
import { readable } from '../../../shared/text.ts';
import { confirm, kilobytes, part } from './artifact-confirm.ts';
import { el } from './dom.ts';

const NAME_MAX = 100;
const SIZE_MAX = 50 * 1024 * 1024;
const URL_MAX = 4096;

/** 送る前に、宛先・セッション・本文を本人が確かめる（直せる） */
export function send(value: unknown, to: unknown, post: (body: object) => Promise<unknown>): Promise<boolean> {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  const suggested: unknown[] = Array.isArray(to) ? to : [to];
  return confirm(
    'artifact-send',
    (dialog) => {
      const shown = readable(text ?? '');
      part<HTMLTextAreaElement>(dialog, 'textarea').value = shown;
      part(dialog, '[data-count]').textContent =
        `${shown.split('\n').length} 行・${[...shown].length} 文字。末尾まで見ると送れます`;
      const boxes = [...dialog.querySelectorAll<HTMLInputElement>('input[name="to"]')];
      for (const box of boxes) box.checked = boxes.length === 1 || suggested.includes(box.value);
    },
    async (dialog) => {
      const recipients = [...dialog.querySelectorAll<HTMLInputElement>('input[name="to"]:checked')].map((b) => b.value);
      if (recipients.length === 0) throw new Error('宛先を選んでください');
      const select = part<HTMLSelectElement>(dialog, 'select');
      const sent = (await post({
        session: select.value || null,
        to: recipients,
        body: readable(part<HTMLTextAreaElement>(dialog, 'textarea').value),
      })) as { session: string };
      // 次の送信も、同じセッションへ（画面を読み直す前でも、増やさない）
      if (![...select.options].some((o) => o.value === sent.session)) {
        select.add(new Option(select.dataset.made, sent.session));
      }
      select.value = sent.session;
    },
  );
}

const fileName = (name: unknown): string =>
  (typeof name === 'string' ? name : '')
    .replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, '_')
    .replace(/^\.+/, '')
    .slice(0, NAME_MAX) || 'download';

export function download(name: unknown, blob: unknown): Promise<boolean> {
  if (!(blob instanceof Blob) || blob.size > SIZE_MAX) return Promise.reject(new Error('保存できるのは 50MB までです'));
  const safe = fileName(name);
  return confirm(
    'artifact-save',
    (dialog) => {
      part(dialog, '[data-name]').textContent = `${safe}（${kilobytes(blob)}）`;
    },
    async () => {
      // 種類を付けない：この画面のオリジンで、開いて実行されないように
      const url = URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' }));
      const link = el('a', '');
      link.href = url;
      link.download = safe;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
  );
}

export function open(target: unknown): Promise<boolean> {
  let url: URL;
  try {
    url = new URL(typeof target === 'string' ? target : '');
  } catch {
    return Promise.reject(new Error('URL の形が違います'));
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.href.length > URL_MAX) {
    return Promise.reject(new Error('開けるのは http と https の URL だけです'));
  }
  // `https://信頼できる名前@別の相手` のような見せかけは断る
  if (url.username !== '' || url.password !== '') return Promise.reject(new Error('利用者名を含む URL は開けません'));
  return confirm(
    'artifact-open',
    (dialog) => {
      part(dialog, '[data-host]').textContent = url.host;
      part(dialog, '[data-url]').textContent = url.href;
    },
    async () => {
      window.open(url.href, '_blank', 'noopener,noreferrer');
    },
  );
}
