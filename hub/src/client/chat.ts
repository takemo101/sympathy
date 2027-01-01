// 会話の画面。なくても、本文は文字のまま読め、フォームの送信と読み直しで使える
import { autosubmit } from './autosubmit.ts';
import { chatForm } from './chat-form.ts';
import { chatLog } from './chat-log.ts';
import { loginExpired } from './dom.ts';

const log = chatLog(document.getElementById('live') as HTMLElement);
autosubmit();
const form = document.getElementById('compose') as HTMLFormElement | null;
const compose = form === null ? null : chatForm(form);

let timer: ReturnType<typeof setTimeout>;
let polling = false;
const poll = async () => {
  clearTimeout(timer);
  if (document.hidden || polling) return;
  polling = true;
  try {
    const response = await fetch(`${location.pathname}/live`, { redirect: 'manual', cache: 'no-store' });
    if (loginExpired(response)) return;
    if (response.ok) {
      // 取り込むのは、同じサーバーがエスケープして組んだ HTML だけ。本文は文字のまま入り、描くときに無害化する
      const next = document.createElement('template');
      next.innerHTML = await response.text();
      for (const part of next.content.querySelectorAll<HTMLElement>('[data-part]')) {
        if (part.dataset.part === 'timeline') {
          log.merge(part);
          continue;
        }
        const old = document.querySelector(`[data-part="${part.dataset.part}"]`);
        if (old !== null && old.innerHTML !== part.innerHTML) old.replaceChildren(...part.childNodes);
      }
      compose?.refresh();
      log.settle();
    }
  } catch {
    // 通信が切れていても、次の回で取り直す
  }
  polling = false;
  // 処理中は、作業の移り変わりが見えるように短くする
  timer = setTimeout(poll, log.busy() ? 2500 : 5000);
};
document.addEventListener('visibilitychange', poll);
timer = setTimeout(poll, 5000);
