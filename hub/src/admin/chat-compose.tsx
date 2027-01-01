import { formatSize } from '../size.ts';
import { Alert, type ChatForm, type Current } from './chat-common.tsx';
import { Icon } from './icons.tsx';

export const Compose = ({ current, form }: { current: Current; form: ChatForm }) => {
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
      <div id="mention-list" class="mentions" role="listbox" aria-label="宛先の候補" hidden />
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
          placeholder="指示を入力。@ で宛先を指定できます"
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
      <p class="recipients-note" role="status" hidden />
      <p class="note" role="status" hidden />
    </form>
  );
};
