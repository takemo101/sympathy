// 共有ファイル（F31）の追加と新しい版：ファイルを上げてから、ID を載せてフォームを送る
import { LIMITS } from '../../../shared/protocol.ts';
import { uploadFile } from './upload.ts';

export function sharedUpload(): void {
  for (const form of document.querySelectorAll<HTMLFormElement>('form[data-shared]')) {
    const input = form.querySelector('input[type="file"]') as HTMLInputElement;
    const name = form.querySelector('input[name="name"]') as HTMLInputElement;
    const id = form.querySelector('input[name="file"]') as HTMLInputElement;
    const note = form.querySelector('[role="alert"]') as HTMLElement;
    const submit = form.querySelector('button[type="submit"]') as HTMLButtonElement;
    const say = (text: string) => {
      note.textContent = text;
      note.hidden = text === '';
    };
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const file = input.files?.[0];
      if (file === undefined) return;
      if (file.size > LIMITS.file) return say(`大きすぎます（${LIMITS.file / 1024 / 1024}MB まで）`);
      // 追加は、選んだファイルの名前。新しい版は、共有ファイルの名前のまま
      const saved = form.dataset.shared === 'new' ? file.name : name.value;
      submit.disabled = true;
      say('');
      try {
        const result = await uploadFile(file, saved);
        if (result === null) return;
        if ('id' in result) {
          name.value = saved;
          id.value = result.id;
          // `submit` の処理を通さずに送る
          form.submit();
          return;
        }
        say(result.error);
      } catch {
        say('アップロードできませんでした。通信を確かめて、もう一度送ってください');
      }
      submit.disabled = false;
    });
    // 戻るで復元された画面は、もう一度送れるようにする
    addEventListener('pageshow', () => {
      submit.disabled = false;
    });
  }
}
