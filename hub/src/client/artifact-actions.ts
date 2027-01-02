// アプリが頼む操作（F25）：エージェントへの送信・ファイルの保存・リンクを開く。どれも、枠の外のこの画面で
// 内容を見せて、本人が押してから行う。枠はこの画面の部品に触れられない
import { readable } from '../../../shared/text.ts';

const NAME_MAX = 100;
const SIZE_MAX = 50 * 1024 * 1024;
const URL_MAX = 4096;
/** 開いた直後の押し間違いを防ぐ */
const ARM_MS = 800;
/** 取り消した直後に、また出させない */
const QUIET_MS = 3000;

let busy = false;
let quietUntil = 0;

export function part<T extends Element>(root: Element, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (found === null) throw new Error('この画面では使えません');
  return found;
}

/**
 * 会話の画面のモーダル（client/viewer-modal.ts）の中では、確認がアプリの枠に重なるので、アプリが描けない
 * 外の見出しを変える。開く側で付ける：外が読み込みを待って見張ると、その前に開いた確認に印が付かない
 */
const outerModal = (): Element | null => window.frameElement?.closest('dialog.viewer') ?? null;
const outside = (confirming: boolean): void => {
  outerModal()?.classList.toggle('confirming', confirming);
};

/**
 * 確認の画面を開き、本人が押して `run` が終われば true。取り消されたら false。
 * 押せるのは、開いてから手を止めて少し経ち、`read` の欄があれば末尾まで見た後だけ
 */
export function confirm(
  id: string,
  fill: (dialog: HTMLElement) => void,
  run: (dialog: HTMLElement) => Promise<void>,
): Promise<boolean> {
  const dialog = document.getElementById(id);
  if (dialog === null) return Promise.reject(new Error('この画面では使えません'));
  // モーダル用の表示は、外に印を付けられないなら確認を出さない（直に開くと、アプリの偽物と区別できない）
  if (document.querySelector('.embed') !== null && outerModal() === null) {
    return Promise.reject(new Error('この画面では使えません'));
  }
  // 開いている画面（許可や削除の確認など）を、アプリが差し替えない
  if (busy || document.querySelector(':popover-open') !== null) {
    return Promise.reject(new Error('別の確認を表示中です'));
  }
  if (Date.now() < quietUntil) return Promise.reject(new Error('取り消されました。少し待ってからやり直してください'));
  busy = true;
  fill(dialog);
  const button = part<HTMLButtonElement>(dialog, '[data-confirm]');
  const failed = dialog.querySelector<HTMLElement>('[data-failed]');
  if (failed !== null) failed.textContent = '';
  const done = Promise.withResolvers<boolean>();
  const listeners = new AbortController();
  const { signal } = listeners;
  let armed = false;
  let read = true;
  let running = false;
  let confirmed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  // 無効にせず印だけにする：押し続けている間の押下も受け取って、数え直す
  const mark = (): void => button.setAttribute('aria-disabled', String(!armed || !read || running));
  const arm = (): void => {
    armed = false;
    mark();
    clearTimeout(timer);
    timer = setTimeout(() => {
      armed = true;
      mark();
    }, ARM_MS);
  };
  const disarmed = (): void => {
    if (!armed) arm();
  };
  const finish = (): void => {
    busy = false;
    outside(false);
    if (!confirmed) quietUntil = Date.now() + QUIET_MS;
    clearTimeout(timer);
    listeners.abort();
    done.resolve(confirmed);
  };

  dialog.addEventListener(
    'toggle',
    (event) => {
      if ((event as ToggleEvent).newState !== 'closed') return;
      outside(false);
      // 送っている途中で閉じても、結果が出るまで次の確認を出さない
      if (!running) finish();
    },
    { signal },
  );
  document.addEventListener('pointerdown', disarmed, { signal, capture: true });
  document.addEventListener('keydown', disarmed, { signal, capture: true });
  button.addEventListener(
    'click',
    async (event) => {
      // 連打の 2 回目以降は、確かめた操作ではない
      if (!armed || !read || running || event.detail > 1) return;
      running = true;
      mark();
      try {
        await run(dialog);
        confirmed = true;
      } catch (e) {
        if (failed !== null) failed.textContent = e instanceof Error ? e.message : '失敗しました';
      }
      running = false;
      // 閉じられていれば、ここで終える。開いていれば、成功なら閉じ、失敗なら直せるように残す
      if (!dialog.matches(':popover-open')) finish();
      else if (confirmed) dialog.hidePopover();
      else mark();
    },
    { signal },
  );

  outside(true);
  dialog.showPopover();
  const text = dialog.querySelector<HTMLElement>('[data-read]');
  if (text !== null) {
    const seen = (): boolean => text.scrollTop + text.clientHeight >= text.scrollHeight - 4;
    text.scrollTop = 0;
    read = seen();
    text.addEventListener(
      'scroll',
      () => {
        if (seen()) read = true;
        mark();
      },
      { signal },
    );
  }
  arm();
  return done.promise;
}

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
      part(dialog, '[data-name]').textContent = `${safe}（${Math.ceil(blob.size / 1024).toLocaleString()} KB）`;
    },
    async () => {
      // 種類を付けない：この画面のオリジンで、開いて実行されないように
      const url = URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' }));
      const link = document.createElement('a');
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
