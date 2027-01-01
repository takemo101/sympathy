import type { SharedFile } from '../hub-types.ts';
import { formatSize } from '../size.ts';
import { Alert, type ChatForm, type Current } from './chat-common.tsx';
import { Icon } from './icons.tsx';

/** `#` の候補と添える版（F31）のための、共有ファイルの一覧。画面の読み直しで入れ替える */
export const SharedNames = ({ files }: { files: readonly SharedFile[] }) => (
  <ul data-part="shared" hidden>
    {files.map((file) => (
      <li data-name={file.name} data-version={file.version} data-size={formatSize(file.size)} />
    ))}
  </ul>
);

export const Compose = ({
  current,
  shared,
  form,
}: {
  current: Current;
  shared: readonly SharedFile[];
  form: ChatForm;
}) => {
  if (current.members.length === 0) {
    return (
      <div class="compose">
        <p>指示を送るには、参加する宛先を選んでください。</p>
        <button type="button" popovertarget="members">
          参加者を追加
        </button>
      </div>
    );
  }
  // 直前に送った宛先を引き継ぐ。最初は、参加者が 1 つのときだけ選んでおく
  const selected = new Set(form.to ?? (current.members.length === 1 ? [current.members[0]?.address] : []));
  return (
    <form id="compose" class="compose" method="post">
      {/* 選んだファイルは、ブラウザのスクリプトが 1 つずつ上げて、ID のチェックボックスにする */}
      <Alert text={form.sendError} />
      <div id="mention-list" class="mentions" role="listbox" aria-label="宛先・共有ファイルの候補" hidden />
      <SharedNames files={shared} />
      <div class="box">
        <fieldset class="to">
          <legend>宛先</legend>
          {current.members.map((m) => (
            <label title={m.description}>
              <input type="checkbox" name="to" value={m.address} checked={selected.has(m.address)} />
              <span>
                <i class={`dot state-${m.busy ? 'busy' : m.link}`} />
                {m.address}
              </span>
            </label>
          ))}
        </fieldset>
        <textarea
          name="body"
          rows={2}
          required
          aria-label="指示"
          aria-autocomplete="list"
          aria-controls="mention-list"
          placeholder="指示を入力。@ で宛先、# で共有ファイル"
        >
          {/* HTML は textarea の先頭の改行を 1 つ捨てる */}
          {`\n${form.body ?? ''}`}
        </textarea>
        <ul class="picked">
          {form.files?.map((file) => (
            <li>
              <label>
                <input type="checkbox" name="file" value={file.id} checked />
                <span>{file.name}</span> <small class="muted">{formatSize(file.size)}</small>
              </label>
            </li>
          ))}
        </ul>
        <div class="tools">
          <label class="pick" hidden>
            <Icon name="clip" />
            添付
            <input type="file" multiple />
          </label>
          <button type="button" class="ghost sm at" hidden>
            <Icon name="at" />
            宛先
          </button>
          <label class="check later" title="エージェントを起こさず、端末の受信箱に置きます">
            <input type="checkbox" name="later" value="on" checked={form.later} />
            <span>あとで</span>
          </label>
          <small class="keys">⌘ / Ctrl + Enter で送信・Markdown 可</small>
          <button type="submit" class="sm">
            <span>送る</span>
            <Icon name="send" />
          </button>
        </div>
      </div>
      <p class="shared-note" role="status" hidden />
      <p class="recipients-note" role="status" hidden />
      <p class="note" role="status" hidden />
    </form>
  );
};
