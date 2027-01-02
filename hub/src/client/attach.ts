// 入力欄の添付。選んだファイルは送る直前に 1 つずつ上げ、フォームには ID だけを載せる
import { FILE_SIZE } from '../../../shared/limit-text.ts';
import { LIMITS } from '../../../shared/protocol.ts';
import { formatSize } from '../format.ts';
import { el, say } from './dom.ts';
import { UPLOAD_FAILED, uploadFile } from './upload.ts';

export interface Attachments {
  /** まだ上げていないファイルがある */
  pending(): boolean;
  /** 全部を上げる。失敗したら、理由を出して false */
  upload(): Promise<boolean>;
  /** 貼り付け・ドロップしたファイルを足す */
  add(files: Iterable<File>): void;
}

export function attachments(form: HTMLFormElement): Attachments {
  const pick = form.querySelector('.pick') as HTMLElement;
  const input = pick.querySelector('input') as HTMLInputElement;
  const list = form.querySelector('.picked') as HTMLElement;
  const note = form.querySelector('.note') as HTMLElement;
  const submit = form.querySelector('button[type="submit"]') as HTMLButtonElement;
  const picked = new Map<HTMLLIElement, File>();
  const label = (file: File): HTMLElement[] => [el('span', '', file.name), el('small', 'muted', formatSize(file.size))];

  const add = (file: File) => {
    const item = el('li', '');
    const remove = el('button', 'ghost sm', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', `${file.name} を外す`);
    remove.addEventListener('click', () => {
      picked.delete(item);
      item.remove();
      say(note, '');
    });
    item.append(...label(file), remove);
    list.append(item);
    picked.set(item, file);
  };

  const addAll = (files: Iterable<File>) => {
    // 送っている間は増やさない
    if (input.disabled) return;
    say(note, '');
    for (const file of files) {
      if (file.size > LIMITS.file) say(note, `${file.name} は大きすぎます（1 つ ${FILE_SIZE} まで）`);
      else if (picked.size + list.querySelectorAll('input:checked').length >= LIMITS.files) {
        say(note, `添付は ${LIMITS.files} 個までです`);
      } else add(file);
    }
  };

  pick.hidden = false;
  input.addEventListener('change', () => {
    addAll(input.files ?? []);
    // 外したファイルを、もう一度選べるようにする
    input.value = '';
  });

  /** 上げ終えた行は、送るフォームに載るチェックボックスにする（失敗して出し直すときも残る） */
  const keep = (item: HTMLLIElement, file: File, id: string) => {
    const box = el('input', '');
    box.type = 'checkbox';
    box.name = 'file';
    box.value = id;
    box.checked = true;
    const wrap = el('label', '');
    wrap.append(box, ...label(file));
    item.replaceChildren(wrap);
    picked.delete(item);
  };

  const lock = (on: boolean) => {
    submit.disabled = on;
    input.disabled = on;
    for (const button of list.querySelectorAll('button')) button.disabled = on;
  };

  return {
    add: addAll,
    pending: () => picked.size > 0,
    async upload() {
      lock(true);
      const total = picked.size;
      try {
        for (const [item, file] of picked) {
          say(note, `アップロード中（${total - picked.size + 1} / ${total}）`);
          const result = await uploadFile(file, file.name);
          if (result === null) return false;
          if ('error' in result) {
            say(note, `${file.name}：${result.error}`);
            return false;
          }
          keep(item, file, result.id);
        }
        say(note, '');
        return true;
      } catch {
        say(note, UPLOAD_FAILED);
        return false;
      } finally {
        lock(false);
      }
    },
  };
}
