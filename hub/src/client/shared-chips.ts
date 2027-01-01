// 本文の `#名前` で添わる共有ファイル（F31）を、添付と同じ列にチップで出す
import { sharedRefsIn, withoutSharedRef } from '../../../shared/mention.ts';
import { LIMITS } from '../../../shared/protocol.ts';
import { el } from './dom.ts';

/** 共有ファイルの一覧は、画面（読み直しで入れ替わる）が持つ */
export const sharedFiles = () =>
  [...document.querySelectorAll<HTMLElement>('[data-part="shared"] li')].map((li) => ({
    name: li.dataset.name ?? '',
    version: li.dataset.version ?? '',
    size: li.dataset.size ?? '',
  }));

/** 返すのは、本文や一覧が変わったときにチップを直す関数。`picked` は添えるもののチップの列 */
export function sharedChips(body: HTMLTextAreaElement, picked: HTMLElement): () => void {
  /** いま出している `#名前` のチップ（同じなら作り直さない） */
  let shownRefs = '';

  const show = () => {
    const files = sharedFiles();
    const names = files.map((f) => f.name);
    const refs = sharedRefsIn(body.value, names).map((name) => files.find((f) => f.name === name));
    const total = refs.length + picked.querySelectorAll('li:not([data-ref])').length;
    const key = JSON.stringify([refs, total > LIMITS.files]);
    // 打つたびに作り直すと、読み上げとフォーカスが飛ぶ
    if (key === shownRefs) return;
    shownRefs = key;
    for (const old of picked.querySelectorAll('li[data-ref]')) old.remove();
    const chips = refs.map((file) => {
      const item = el('li', 'ref');
      item.dataset.ref = file?.name ?? '';
      const remove = el('button', 'ghost sm', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', `${file?.name} を外す`);
      remove.addEventListener('click', () => {
        body.value = withoutSharedRef(body.value, names, file?.name ?? '');
        body.dispatchEvent(new Event('input', { bubbles: true }));
        body.focus();
      });
      item.append(
        el('i', '', '#'),
        el('span', '', file?.name ?? ''),
        el('small', 'muted', `版 ${file?.version}・${file?.size}`),
        remove,
      );
      return item;
    });
    if (total > LIMITS.files) {
      const over = el('li', 'over', `添付は、共有ファイルと合わせて ${LIMITS.files} 個までです`);
      over.dataset.ref = '';
      over.setAttribute('role', 'alert');
      // 列が溢れて隠れないように、先頭に出す
      chips.unshift(over);
    }
    picked.prepend(...chips);
  };

  // ファイルを添えたり外したりしたら、上限の表示を直す
  new MutationObserver(show).observe(picked, { childList: true });
  return show;
}
