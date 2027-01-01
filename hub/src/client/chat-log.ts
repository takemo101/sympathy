// 会話の本体（発言と処理中の行）：本文の描画、末尾への追従と「最新へ」、読み直しの取り込み
import { clock } from '../format.ts';
import { renderBody } from './render.ts';

export interface ChatLog {
  /** 読み直した発言の一覧を取り込む */
  merge(next: Element): void;
  /** 取り込みの後に呼ぶ：末尾を見ていれば付いていき、「最新へ」を直す */
  settle(): void;
  /** 処理中の行がある */
  busy(): boolean;
}

export function chatLog(live: HTMLElement): ChatLog {
  const timeline = live.querySelector('[data-part="timeline"]') as HTMLElement;
  const pending = live.querySelector('[data-part="pending"]') as HTMLElement;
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
  const grown = new ResizeObserver(follow);
  grown.observe(timeline);
  grown.observe(pending);

  /** 処理中の経過時間は、読み直しの間も進める */
  setInterval(() => {
    for (const time of pending.querySelectorAll<HTMLElement>('[data-seconds]')) {
      const seconds = Number(time.dataset.seconds) + 1;
      time.dataset.seconds = String(seconds);
      time.textContent = clock(seconds);
    }
  }, 1000);

  const renderEntry = (entry: HTMLElement): void => {
    const body = entry.querySelector<HTMLElement>('.body[data-markdown]');
    const id = entry.dataset.id;
    if (body !== null && id !== undefined) renderBody(body, id);
  };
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

  return {
    /** 足りない発言だけを足し、ある発言は見出しだけを直す（描いた図と枠を作り直さない） */
    merge(next) {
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
    },
    settle() {
      follow();
      showJump();
    },
    busy: () => pending.childElementCount > 0,
  };
}
