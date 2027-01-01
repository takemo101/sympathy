// 会話の画面。なくても、本文は文字のまま読め、フォームの送信と読み直しで使える
import { attachments } from './attach.ts';
import { autosubmit } from './autosubmit.ts';
import { type Composer, composer, type Draft } from './compose.ts';
import { renderBody } from './render.ts';

const live = document.getElementById('live') as HTMLElement;
const timeline = live.querySelector('[data-part="timeline"]') as HTMLElement;
const form = document.getElementById('compose') as HTMLFormElement | null;
const atEnd = () => live.scrollHeight - live.scrollTop - live.clientHeight < 60;

/** 図や枠は後から高さが決まるので、末尾を見ている間は付いていく */
let following = true;

/** 上を読んでいる間に出す「最新へ」。その間に届いた発言の数も出す */
const jump = document.querySelector<HTMLButtonElement>('.jump');
const jumpLabel = jump?.querySelector('span');
let unseen = 0;
const showJump = () => {
  if (jump === null || jumpLabel == null) return;
  const away = live.scrollHeight - live.scrollTop - live.clientHeight > 200;
  if (!away) unseen = 0;
  jump.hidden = !away;
  const text = unseen > 0 ? `新しい発言 ${unseen} 件` : '最新へ';
  if (jumpLabel.textContent !== text) jumpLabel.textContent = text;
};
jump?.addEventListener('click', () => {
  following = true;
  const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  live.scrollTo({ top: live.scrollHeight, behavior });
});

live.addEventListener('scroll', () => {
  following = atEnd();
  showJump();
});
const follow = () => {
  if (following) live.scrollTop = live.scrollHeight;
};
const pending = live.querySelector('[data-part="pending"]') as HTMLElement;
const grown = new ResizeObserver(follow);
grown.observe(timeline);
grown.observe(pending);

/** 処理中の経過時間は、読み直しの間も進める */
setInterval(() => {
  for (const time of pending.querySelectorAll<HTMLElement>('[data-seconds]')) {
    const seconds = Number(time.dataset.seconds) + 1;
    time.dataset.seconds = String(seconds);
    time.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }
}, 1000);

function renderEntry(entry: HTMLElement): void {
  const body = entry.querySelector<HTMLElement>('.body[data-markdown]');
  const id = entry.dataset.id;
  if (body !== null && id !== undefined) renderBody(body, id);
}
for (const entry of timeline.querySelectorAll<HTMLElement>(':scope > [data-id]')) renderEntry(entry);
follow();

// 枠の中身が知らせる高さ。送り主の枠を確かめ、数だけを使う
addEventListener('message', (event) => {
  const height = (event.data as { sympathyHeight?: unknown } | null)?.sympathyHeight;
  if (typeof height !== 'number' || !Number.isFinite(height)) return;
  for (const frame of timeline.querySelectorAll('iframe')) {
    if (frame.contentWindow !== event.source) continue;
    frame.style.height = `${Math.min(Math.max(height, 60), 640)}px`;
  }
});

autosubmit();

/** 端末どうしのやりとりを、まとめて畳む・開く */
const fold = document.getElementById('fold');
if (fold !== null) {
  fold.hidden = false;
  fold.addEventListener('click', () => {
    const folds = [...timeline.querySelectorAll('details')];
    const open = !folds.some((d) => d.open);
    for (const details of folds) details.open = open;
  });
}

let compose: Composer | null = null;
if (form !== null) {
  const body = form.elements.namedItem('body') as HTMLTextAreaElement;
  const key = `sympathy:compose:${location.pathname}`;
  const recipients = composer(form);
  compose = recipients;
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
}

/** 足りない発言だけを足し、ある発言は見出しだけを直す（描いた図と枠を作り直さない） */
function mergeTimeline(next: Element): void {
  const current = new Map<string, Element>();
  for (const child of [...timeline.children]) {
    const id = (child as HTMLElement).dataset.id;
    if (id === undefined) child.remove();
    else current.set(id, child);
  }
  for (const incoming of [...next.children] as HTMLElement[]) {
    const id = incoming.dataset.id;
    const existing = id === undefined ? undefined : current.get(id);
    if (existing === undefined) {
      timeline.append(incoming);
      renderEntry(incoming);
      if (!following && incoming.classList.contains('msg')) unseen += 1;
      continue;
    }
    current.delete(id as string);
    // 添付は、消えたときだけ変わる（再生中の映像は作り直さない）
    for (const part of ['.meta', '.files']) {
      const old = existing.querySelector(part);
      const fresh = incoming.querySelector(part);
      if (old !== null && fresh !== null && old.innerHTML !== fresh.innerHTML) old.replaceWith(fresh);
    }
  }
  for (const gone of current.values()) gone.remove();
  // 「まだ発言がありません」などの案内は先頭に置く
  for (const note of [...timeline.querySelectorAll(':scope > .hint')]) timeline.prepend(note);
}

let timer: ReturnType<typeof setTimeout>;
let polling = false;
const poll = async () => {
  clearTimeout(timer);
  if (document.hidden || polling) return;
  polling = true;
  try {
    const response = await fetch(`${location.pathname}/live`, { redirect: 'manual', cache: 'no-store' });
    // ログインの期限が切れると、ログイン画面への移動が返る
    if (response.type === 'opaqueredirect') {
      location.assign('/admin/login');
      return;
    }
    if (response.ok) {
      // 取り込むのは、同じサーバーがエスケープして組んだ HTML だけ。本文は文字のまま入り、描くときに無害化する
      const next = document.createElement('template');
      next.innerHTML = await response.text();
      for (const part of next.content.querySelectorAll<HTMLElement>('[data-part]')) {
        if (part.dataset.part === 'timeline') {
          mergeTimeline(part);
          continue;
        }
        const old = document.querySelector(`[data-part="${part.dataset.part}"]`);
        if (old !== null && old.innerHTML !== part.innerHTML) old.replaceChildren(...part.childNodes);
      }
      compose?.refresh();
      follow();
      showJump();
    }
  } catch {
    // 通信が切れていても、次の回で取り直す
  }
  polling = false;
  // 処理中は、作業の移り変わりが見えるように短くする
  timer = setTimeout(poll, pending.childElementCount > 0 ? 2500 : 5000);
};
document.addEventListener('visibilitychange', poll);
timer = setTimeout(poll, 5000);
