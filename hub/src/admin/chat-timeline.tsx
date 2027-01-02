import { type Activity, OWNER } from '../../../shared/protocol.ts';
import { clock } from '../format.ts';
import type { ChatLiveView, Pending, ShownMessage } from '../hub-types.ts';
import { formatAddress } from '../store-types.ts';
import { Attachments } from './attachment-views.tsx';
import { Icon } from './icons.tsx';
import { jst, State } from './view-common.tsx';

/** これより長い端末どうしの発言は、畳んで出す */
const FOLD_LENGTH = 600;

/** 畳んだ発言の手がかり：記号だけの行を飛ばした最初の行 */
const excerpt = (body: string): string =>
  (body.split('\n').find((line) => /[\p{L}\p{N}]/u.test(line) && !line.startsWith('```')) ?? '')
    .replace(/^[\s#>*-]+/, '')
    .slice(0, 80);

/** 送り主の印の色。同じ宛先はいつも同じ色にする */
const hue = (address: string): number => [...address].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 6;

/** 宛先（`端末/プロジェクト`）の、短い呼び名 */
const projectOf = (address: string): string => address.slice(address.indexOf('/') + 1);

/** 送り主の印。色は `seed`、字は `name` の頭文字 */
const Avatar = ({ seed, name }: { seed: string; name: string }) => (
  <span class={`avatar hue${hue(seed)}`} aria-hidden="true">
    {name.charAt(0).toUpperCase()}
  </span>
);

/**
 * 1 つの本文を複数の相手に送ったものを、1 つの発言にまとめる：
 * 画面からの同じ指示（起点が同じ持ち主の依頼）と、回答とそのメンションで届けた依頼
 */
function grouped(messages: readonly ShownMessage[]): [ShownMessage, ...ShownMessage[]][] {
  const groups: [ShownMessage, ...ShownMessage[]][] = [];
  for (const message of messages) {
    const last = groups.at(-1);
    const same =
      last !== undefined &&
      formatAddress(message.from) === formatAddress(last[0].from) &&
      (formatAddress(message.from) === OWNER
        ? last[0].root === message.root
        : message.cause !== null && last[0].replyTo === message.cause && last[0].body === message.body);
    if (same) last.push(message);
    else groups.push([message]);
  }
  return groups;
}

const Entry = ({ messages }: { messages: readonly [ShownMessage, ...ShownMessage[]] }) => {
  const [message] = messages;
  const from = formatAddress(message.from);
  const to = formatAddress(message.to);
  // 自分の指示は右の吹き出し、ほかの人と端末は左の札、端末どうしは字下げ
  const tone = from === OWNER ? (message.mine ? 'mine' : 'person') : to === OWNER ? 'answer' : 'between';
  const name = from === OWNER ? message.fromLabel : projectOf(from);
  const at = jst(message.createdAt);
  // 終わったものは、状態を出さない。持ち主への回答は配らないので、状態がない
  const waiting = (m: ShownMessage) => tone !== 'answer' && m.state !== 'done';
  const meta = (
    <>
      {/* 自分の指示は右寄せで分かる。読み上げには名前を残す */}
      <b class={tone === 'mine' ? 'sr-only' : undefined}>{message.fromLabel}</b>
      {/* 自分への回答の宛先は、言うまでもない */}
      {messages.length === 1 && !(tone === 'answer' && message.toLabel === 'あなた') && (
        <span>→ {message.toLabel}</span>
      )}
      {messages.length > 1 &&
        messages.map((m) => (
          <span class="rcpt">
            → {m.toLabel} {waiting(m) && <State state={m.state} later={m.later} />}
          </span>
        ))}
      <time title={`${at} JST`}>{at.slice(11, 16)}</time>
      {!message.ok && <span class="badge bad">失敗</span>}
      {messages.length === 1 && waiting(message) && <State state={message.state} later={message.later} />}
    </>
  );
  // 本文は文字のまま送り、ブラウザが無害化して描く
  const body = (
    <>
      {(message.body !== '' || message.files.length === 0) && (
        <div class="body" data-markdown={message.body === '' ? undefined : true}>
          {message.body === '' ? '（本文なし）' : message.body}
        </div>
      )}
      <Attachments files={message.files} preview />
    </>
  );
  return (
    <li class={`msg ${tone}${message.ok ? '' : ' failed'}`} data-id={message.id}>
      {tone !== 'mine' && <Avatar seed={message.fromLabel} name={name} />}
      {tone === 'between' ? (
        <details class="content" open={!message.ok || message.body.length <= FOLD_LENGTH}>
          <summary class="meta">
            {meta}
            <span class="excerpt">{excerpt(message.body) || message.files.map((f) => f.name).join('、')}</span>
          </summary>
          {body}
        </details>
      ) : (
        <div class="content">
          <div class="meta">{meta}</div>
          {body}
        </div>
      )}
    </li>
  );
};

const WEEKDAYS = '日月火水木金土';

/** 日付の区切りの文。`date` は日本時間の `YYYY-MM-DD` */
const dayLabel = (date: string): string => {
  const [, month = '', day = ''] = date.split('-');
  return `${Number(month)}月${Number(day)}日（${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]}）`;
};

export const Timeline = ({ thread }: { thread: ChatLiveView['thread'] }) => {
  let day = '';
  return (
    <ol class="timeline" data-part="timeline">
      {thread.older && <li class="hint">直近の 100 件を表示しています。</li>}
      {thread.messages.length === 0 && <li class="hint">宛先を選んで、指示を送ってください。</li>}
      {grouped(thread.messages).flatMap((messages) => {
        const date = jst(messages[0].createdAt).slice(0, 10);
        const entry = <Entry messages={messages} />;
        if (date === day) return [entry];
        day = date;
        // 読み直しで場所を保てるように、区切りにも ID を付ける
        return [
          <li class="day" data-id={`day-${date}`}>
            {dayLabel(date)}
          </li>,
          entry,
        ];
      })}
    </ol>
  );
};

const ACTIVITY: Record<Activity, string> = {
  think: '考えています',
  read: 'ファイルを読んでいます',
  search: '検索しています',
  edit: 'ファイルを編集しています',
  execute: 'コマンドを実行しています',
  fetch: '情報を取得しています',
  tool: 'ツールを使っています',
  answer: '回答を書いています',
};

const PHASE: Record<Pending['phase'], string> = {
  running: '処理中',
  waiting: '順番を待っています',
  offline: '端末の接続を待っています',
  interrupted: '処理中に切断しました。再接続を待っています',
  silent: '端末の応答がありません',
  held: '受信箱にあります。端末で取り出すまで待ちます',
  taken: '端末で対応中です',
};

/** 端末がいま何をしているか。会話の末尾に出す */
export const PendingList = ({ session, items }: { session: string; items: readonly Pending[] }) => (
  <ul class="pending" data-part="pending">
    {items.map((item) => (
      <li class={item.phase} data-address={item.address}>
        <Avatar seed={item.address} name={projectOf(item.address)} />
        <span class="doing">
          <b>{item.address}</b>
          <span class={item.phase === 'interrupted' || item.phase === 'silent' ? 'bad' : undefined}>
            {item.activity === null ? PHASE[item.phase] : ACTIVITY[item.activity]}
          </span>
          {item.phase === 'running' && (
            <span class="dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          )}
          {item.seconds !== null && <time data-seconds={item.seconds}>{clock(item.seconds)}</time>}
        </span>
        <form method="post" action={`${session}/stop`}>
          <input type="hidden" name="id" value={item.id} />
          <button type="submit" class="quiet sm">
            <Icon name="stop" />
            {item.phase === 'held' || item.phase === 'taken' ? '取り消す' : '止める'}
          </button>
        </form>
      </li>
    ))}
  </ul>
);
