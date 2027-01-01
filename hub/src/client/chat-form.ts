// 入力欄：書きかけの控え・キーでの送信・添付の貼り付けとドロップ・送信
import { attachments } from './attach.ts';
import { type Composer, composer, type Draft } from './compose.ts';

export function chatForm(form: HTMLFormElement): Composer {
  const body = form.elements.namedItem('body') as HTMLTextAreaElement;
  const key = `sympathy:compose:${location.pathname}`;
  const recipients = composer(form);
  // 右のパネルの共有ファイルの「添える」。一覧は読み直しで入れ替わるので、まとめて受ける
  document.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-insert]') : null;
    if (button?.dataset.insert !== undefined) recipients.insert(button.dataset.insert);
  });
  const url = new URL(location.href);
  if (url.searchParams.has('sent')) {
    sessionStorage.removeItem(key);
    url.searchParams.delete('sent');
    history.replaceState(null, '', url);
  } else if (body.value === '') {
    // ログインの期限切れや画面の移動をはさんでも、書きかけを戻す
    const saved = sessionStorage.getItem(key);
    if (saved !== null) recipients.restore(JSON.parse(saved) as Draft);
  }
  // 宛先のチェックとメンションの反映は、`composer` が先に済ませる
  const save = () => sessionStorage.setItem(key, JSON.stringify(recipients.draft()));
  form.addEventListener('input', save);
  form.addEventListener('change', save);
  body.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.isComposing || event.keyCode === 229)
      return;
    event.preventDefault();
    form.requestSubmit();
  });
  let sending = false;
  const attached = attachments(form);
  body.addEventListener('paste', (event) => {
    const files = event.clipboardData?.files;
    if (files === undefined || files.length === 0) return;
    event.preventDefault();
    attached.add(files);
  });
  form.addEventListener('dragover', (event) => {
    if (event.dataTransfer?.types.includes('Files') !== true) return;
    event.preventDefault();
    form.classList.add('dropping');
  });
  form.addEventListener('dragleave', (event) => {
    if (!form.contains(event.relatedTarget as Node | null)) form.classList.remove('dropping');
  });
  form.addEventListener('drop', (event) => {
    if (event.dataTransfer?.types.includes('Files') !== true) return;
    event.preventDefault();
    form.classList.remove('dropping');
    attached.add(event.dataTransfer.files);
  });
  // パソコンでは、開いてすぐ打てる
  if (matchMedia('(pointer: fine)').matches) body.focus({ preventScroll: true });
  form.addEventListener('submit', (event) => {
    if (sending || !recipients.ready()) {
      event.preventDefault();
      return;
    }
    sending = true;
    if (!attached.pending()) return;
    // 先にファイルを上げてから、同じ送信をやり直す
    event.preventDefault();
    void attached.upload().then((uploaded) => {
      sending = false;
      if (uploaded) form.requestSubmit();
    });
  });
  // 戻るで復元された画面は、もう一度送れるようにする
  addEventListener('pageshow', () => {
    sending = false;
  });
  return recipients;
}
