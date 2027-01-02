// 会話の発言と、処理中の行
import { Square } from 'lucide-react';
import { memo, type ReactNode, useEffect, useState } from 'react';
import { Attachments } from '@/components/attachments';
import { ErrorAlert, ToneBadge } from '@/components/common';
import { Markdown } from '@/components/markdown';
import { Button } from '@/components/ui/button';
import { post } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { type Activity, OWNER } from '../../../../../shared/protocol.ts';
import { clock, jst, STATE } from '../../../format.ts';
import type { ChatThread, Pending, ShownMessage } from '../../../hub-types.ts';
import { formatAddress, type MessageState } from '../../../store-types.ts';
import { apiPath } from './api-path.ts';
import { Avatar, projectOf } from './avatar.tsx';
import { dayLabel, excerpt, type Group, grouped } from './grouping.ts';

/** これより長い端末どうしの発言は、畳んで出す */
const FOLD_LENGTH = 600;

const State = ({ state, later }: { state: MessageState; later: boolean }) => (
  <ToneBadge tone={STATE[state].tone as 'warn' | 'off'}>
    {later && state !== 'done' ? (state === 'queued' ? '受信箱' : '対応中') : STATE[state].label}
  </ToneBadge>
);

type Tone = 'mine' | 'person' | 'answer' | 'between';

const Entry = ({ messages }: { messages: Group }) => {
  const [message] = messages;
  const from = formatAddress(message.from);
  const to = formatAddress(message.to);
  // 自分の指示は右の吹き出し、ほかの人と端末は左の札、端末どうしは字下げ
  const tone: Tone = from === OWNER ? (message.mine ? 'mine' : 'person') : to === OWNER ? 'answer' : 'between';
  const name = from === OWNER ? message.fromLabel : projectOf(from);
  const at = jst(message.createdAt);
  // 終わったものは、状態を出さない。持ち主への回答は配らないので、状態がない
  const waiting = (m: ShownMessage) => tone !== 'answer' && m.state !== 'done';
  const meta = (
    <>
      {/* 自分の指示は右寄せで分かる。読み上げには名前を残す */}
      <b className={cn('text-sm font-bold text-foreground', tone === 'mine' && 'sr-only')}>{message.fromLabel}</b>
      {/* 自分への回答の宛先は、言うまでもない */}
      {messages.length === 1 && !(tone === 'answer' && message.toLabel === 'あなた') && (
        <span>→ {message.toLabel}</span>
      )}
      {messages.length > 1 &&
        messages.map((m) => (
          <span key={m.id} className="inline-flex items-center gap-1">
            → {m.toLabel} {waiting(m) && <State state={m.state} later={m.later} />}
          </span>
        ))}
      <time title={`${at} JST`}>{at.slice(11, 16)}</time>
      {!message.ok && <ToneBadge tone="bad">失敗</ToneBadge>}
      {messages.length === 1 && waiting(message) && <State state={message.state} later={message.later} />}
    </>
  );
  const body = (
    <>
      {/* 返事は紙の上にそのまま、自分の指示は色の吹き出し、端末どうしは薄い札で、見分ける */}
      {(message.body !== '' || message.files.length === 0) && (
        <div
          className={cn(
            'mt-1 min-w-0 leading-7 [overflow-wrap:anywhere]',
            tone === 'mine' && 'rounded-2xl rounded-br-md bg-accent px-4 py-2.5',
            tone === 'person' && 'rounded-2xl rounded-tl-md bg-muted px-4 py-2.5',
            tone === 'between' && 'rounded-xl border border-dashed px-3.5 py-2 text-muted-foreground',
            !message.ok && 'rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-foreground',
          )}
        >
          {message.body === '' ? '（本文なし）' : <Markdown text={message.body} messageId={message.id} />}
        </div>
      )}
      <Attachments files={message.files} mine={tone === 'mine'} />
    </>
  );
  const line = cn(
    'relative flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground [overflow-wrap:anywhere]',
    tone === 'mine' && 'justify-end',
  );
  return (
    <li
      data-id={message.id}
      data-tone={tone}
      className={cn(
        tone === 'mine' ? 'flex justify-end' : 'grid grid-cols-[2.25rem_minmax(0,1fr)] gap-3',
        tone === 'between' && 'pl-12',
      )}
    >
      {tone !== 'mine' && (
        <Avatar
          seed={message.fromLabel}
          name={name}
          className={tone === 'between' ? 'size-6 justify-self-end text-xs' : 'mt-0.5 size-9'}
        />
      )}
      {tone === 'between' ? (
        <Between open={!message.ok || message.body.length <= FOLD_LENGTH}>
          <summary
            className={cn(
              line,
              "cursor-pointer list-none before:content-['▸'] group-open:before:content-['▾'] [&::-webkit-details-marker]:hidden",
            )}
          >
            {meta}
            <span className="w-full min-w-0 truncate group-open:hidden">
              {excerpt(message.body) || message.files.map((f) => f.name).join('、')}
            </span>
          </summary>
          {body}
        </Between>
      ) : (
        <div className={cn('min-w-0', tone === 'mine' && 'flex max-w-[min(85%,44rem)] flex-col items-end')}>
          <div className={line}>{meta}</div>
          {body}
        </div>
      )}
    </li>
  );
};

/** 開閉は利用者が持つ（読み直しで戻さない） */
const Between = ({ open, children }: { open: boolean; children: ReactNode }) => {
  const [initial] = useState(open);
  return (
    <details className="group min-w-0" open={initial}>
      {children}
    </details>
  );
};

const Hint = ({ children }: { children: ReactNode }) => (
  <li className="py-10 text-center text-muted-foreground">{children}</li>
);

export const Timeline = memo(function Timeline({ thread }: { thread: ChatThread }) {
  let day = '';
  return (
    <ol className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-6 md:px-6" aria-label="発言">
      {thread.older && <Hint>直近の 100 件を表示しています。</Hint>}
      {thread.messages.length === 0 && <Hint>宛先を選んで、指示を送ってください。</Hint>}
      {grouped(thread.messages).flatMap((messages) => {
        const date = jst(messages[0].createdAt).slice(0, 10);
        const entry = <Entry key={messages[0].id} messages={messages} />;
        if (date === day) return [entry];
        day = date;
        return [
          <li
            key={`day-${date}`}
            className="flex items-center gap-4 text-xs font-semibold text-muted-foreground before:flex-1 before:border-t before:border-border/70 after:flex-1 after:border-t after:border-border/70"
          >
            {dayLabel(date)}
          </li>,
          entry,
        ];
      })}
    </ol>
  );
});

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

const Dots = () => (
  <span className="inline-flex gap-1 self-center" aria-hidden="true">
    {['', '[animation-delay:200ms]', '[animation-delay:400ms]'].map((delay) => (
      <i key={delay} className={cn('size-1 rounded-full bg-current motion-safe:animate-pulse', delay)} />
    ))}
  </span>
);

const PendingRow = ({ session, item, ticks }: { session: string; item: Pending; ticks: number }) => {
  const { run, pending, error } = useAction();
  const stop = () => run(() => post(`${apiPath(session)}/stop`, { id: item.id }));
  return (
    <li
      data-phase={item.phase}
      data-address={item.address}
      className="grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-3 py-2"
    >
      <Avatar
        seed={item.address}
        name={projectOf(item.address)}
        className={cn('size-9', item.phase !== 'running' && 'opacity-45')}
      />
      <span className="flex flex-wrap items-baseline gap-x-2 text-sm text-muted-foreground">
        <b className="text-foreground">{item.address}</b>
        <span className={item.phase === 'interrupted' || item.phase === 'silent' ? 'text-destructive' : undefined}>
          {item.activity === null ? PHASE[item.phase] : ACTIVITY[item.activity]}
        </span>
        {item.phase === 'running' && <Dots />}
        {item.seconds !== null && <time className="tabular-nums">{clock(item.seconds + ticks)}</time>}
      </span>
      <Button variant="outline" size="sm" disabled={pending} onClick={stop}>
        <Square />
        {item.phase === 'held' || item.phase === 'taken' ? '取り消す' : '止める'}
      </Button>
      <div className="col-span-3">
        <ErrorAlert text={error} />
      </div>
    </li>
  );
};

/** 端末がいま何をしているか。会話の末尾に出す。経過時間は、読み直しの間も進める */
export function PendingList({
  session,
  items,
}: {
  /** セッションの画面の path */
  session: string;
  items: readonly Pending[];
}) {
  const [ticks, setTicks] = useState({ items, count: 0 });
  useEffect(() => {
    const timer = setInterval(
      () => setTicks((last) => ({ items, count: last.items === items ? last.count + 1 : 1 })),
      1000,
    );
    return () => clearInterval(timer);
  }, [items]);
  return (
    <ul className="mx-auto w-full max-w-4xl px-4 pb-4 md:px-6" aria-label="処理中">
      {items.map((item) => (
        <PendingRow key={item.id} session={session} item={item} ticks={ticks.items === items ? ticks.count : 0} />
      ))}
    </ul>
  );
}
