// 入力欄の添付。選んだファイルは送る直前に 1 つずつ上げ、フォームには ID だけを載せる
import { LIMITS } from '../../../shared/protocol.ts';
import { formatSize } from '../size.ts';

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
  const say = (text: string) => {
    note.textContent = text;
    note.hidden = text === '';
  };
  const label = (file: File): HTMLElement[] => {
    const name = document.createElement('span');
    name.textContent = file.name;
    const size = document.createElement('small');
    size.className = 'muted';
    size.textContent = formatSize(file.size);
    return [name, size];
  };

  const add = (file: File) => {
    const item = document.createElement('li');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'ghost sm';
    remove.textContent = '外す';
    remove.setAttribute('aria-label', `${file.name} を外す`);
    remove.addEventListener('click', () => {
      picked.delete(item);
      item.remove();
      say('');
    });
    item.append(...label(file), remove);
    list.append(item);
    picked.set(item, file);
  };

  const addAll = (files: Iterable<File>) => {
    // 送っている間は増やさない
    if (input.disabled) return;
    say('');
    for (const file of files) {
      if (file.size > LIMITS.file) say(`${file.name} は大きすぎます（1 つ ${LIMITS.file / 1024 / 1024}MB まで）`);
      else if (picked.size + list.querySelectorAll('input:checked').length >= LIMITS.files) {
        say(`添付は ${LIMITS.files} 個までです`);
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
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.name = 'file';
    box.value = id;
    box.checked = true;
    const wrap = document.createElement('label');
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
          say(`アップロード中（${total - picked.size + 1} / ${total}）`);
          const response = await fetch(`/admin/files?name=${encodeURIComponent(file.name)}`, {
            method: 'POST',
            body: file,
            redirect: 'manual',
          });
          // ログインの期限が切れると、ログイン画面への移動が返る
          if (response.type === 'opaqueredirect') {
            location.assign('/admin/login');
            return false;
          }
          const result = (await response.json()) as { id: string; message: string };
          if (!response.ok) {
            say(`${file.name}：${result.message}`);
            return false;
          }
          keep(item, file, result.id);
        }
        say('');
        return true;
      } catch {
        say('アップロードできませんでした。通信を確かめて、もう一度送ってください');
        return false;
      } finally {
        lock(false);
      }
    },
  };
}
