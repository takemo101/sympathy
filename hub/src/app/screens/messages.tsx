// 履歴・メッセージ 1 件・受信箱
import { Trash2 } from 'lucide-react';
import { Link, type RouteObject, useLoaderData } from 'react-router';
import { Attachments } from '@/components/attachments';
import { ErrorAlert, Muted, Section, Short, Time, type Tone, ToneBadge } from '@/components/common';
import { DataTable, NoRows } from '@/components/data-table';
import { Page, useNav } from '@/components/layout';
import { State } from '@/components/message-state';
import { Confirm } from '@/components/modal';
import { ScopedPage, useScope } from '@/components/scope';
import { Button } from '@/components/ui/button';
import { get, post } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import type { InboxData, MessageData, MessagesData } from '../../api/messages.ts';
import { party } from '../../format.ts';
import type { InboxRow } from '../../hub-types.ts';
import { scopeQuery } from '../../paths.ts';

const Kind = ({ kind, ok }: { kind: 'request' | 'reply'; ok: boolean }) => {
  if (kind === 'request') return <span>依頼</span>;
  return ok ? <span>返信（成功）</span> : <span className="text-destructive">返信（失敗）</span>;
};

const messagePath = (id: string) => `/admin/messages/${id}`;

function History() {
  const { messages } = useLoaderData() as MessagesData;
  return (
    <ScopedPage view="history">
      {messages.length === 0 ? (
        <NoRows>
          メッセージはありません。
          <Link className="underline" to="/admin/chat">
            チャット
          </Link>
          から指示を送ると、ここに残ります。
        </NoRows>
      ) : (
        <DataTable
          rows={messages}
          rowKey={(m) => m.id}
          columns={[
            {
              head: '時刻',
              cell: (m) => (
                <Link className="underline" to={messagePath(m.id)}>
                  <Short at={m.createdAt} />
                </Link>
              ),
            },
            { head: '送り主', cell: (m) => party(m.from) },
            { head: '宛先', cell: (m) => party(m.to) },
            { head: '種類', cell: (m) => <Kind kind={m.kind} ok={m.ok} /> },
            { head: '状態', cell: (m) => <State state={m.state} /> },
          ]}
        />
      )}
      <Muted className="mt-3">直近の 100 件を表示します。完了したものは 30 日で削除されます。</Muted>
    </ScopedPage>
  );
}

const INBOX: Record<InboxRow['status'], { label: string; tone: Tone }> = {
  queued: { label: '未着手', tone: 'warn' },
  running: { label: '対応中', tone: 'warn' },
  done: { label: '完了', tone: 'off' },
  failed: { label: '失敗', tone: 'bad' },
  cancelled: { label: '取り消し', tone: 'off' },
};

function Inbox() {
  const { rows } = useLoaderData() as InboxData;
  const scope = useScope();
  const { run, pending, error } = useAction();
  return (
    <ScopedPage view="inbox">
      <ErrorAlert text={error} />
      {rows.length === 0 ? (
        <NoRows>
          受信箱は空です。
          <Link className="underline" to="/admin/chat">
            チャット
          </Link>
          で「あとで」を付けて送ると、ここに入ります。
        </NoRows>
      ) : (
        <DataTable
          rows={rows}
          rowKey={(row) => row.id}
          columns={[
            {
              head: '状態',
              cell: (row) => <ToneBadge tone={INBOX[row.status].tone}>{INBOX[row.status].label}</ToneBadge>,
            },
            {
              head: '内容',
              cell: (row) => (
                <Link className="underline" to={messagePath(row.id)}>
                  {row.excerpt}
                </Link>
              ),
            },
            { head: '宛先', cell: (row) => row.to },
            { head: '送り主', cell: (row) => row.from },
            { head: '時刻', cell: (row) => <Short at={row.createdAt} /> },
            {
              head: '操作',
              cell: (row) =>
                (row.status === 'queued' || row.status === 'running') && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pending}
                    onClick={() => run(() => post(`/admin/api/inbox/${row.id}/cancel${scopeQuery(scope)}`))}
                  >
                    取り消す
                  </Button>
                ),
            },
          ]}
        />
      )}
      <Muted className="mt-3">
        直近の 100 件を表示します。端末では <code>sympathy inbox</code> で取り出します。
      </Muted>
    </ScopedPage>
  );
}

function MessageDetail() {
  const { message } = useLoaderData() as MessageData;
  const { viewer } = useNav();
  return (
    <Page title="メッセージの詳細">
      <dl className="mb-8 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 [overflow-wrap:anywhere] [&>dt]:text-muted-foreground">
        <dt>時刻</dt>
        <dd>
          <Time at={message.createdAt} />
        </dd>
        <dt>送り主</dt>
        <dd>{message.fromLabel}</dd>
        <dt>宛先</dt>
        <dd>{message.toLabel}</dd>
        <dt>種類</dt>
        <dd>
          <Kind kind={message.kind} ok={message.ok} />
        </dd>
        <dt>状態</dt>
        <dd>
          <State state={message.state} />
        </dd>
        <dt>受け渡し</dt>
        <dd>{message.hop}</dd>
        {message.replyTo !== null && (
          <>
            <dt>依頼</dt>
            <dd>
              <Link className="underline" to={messagePath(message.replyTo)}>
                {message.replyTo}
              </Link>
            </dd>
          </>
        )}
        <dt>ID</dt>
        <dd>{message.id}</dd>
      </dl>
      <Section title="本文">
        {/* 履歴は、書かれたままの文字を見せる */}
        <pre className="rounded-md border bg-muted p-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
          {message.body}
        </pre>
      </Section>
      {message.files.length > 0 && (
        <Section title="添付">
          <Attachments files={message.files} preview={false} />
        </Section>
      )}
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm">
          <Link to="/admin/messages">一覧に戻る</Link>
        </Button>
        {viewer.admin && (
          <Confirm
            trigger={
              <Button variant="destructive" size="sm">
                <Trash2 />
                削除…
              </Button>
            }
            title="このメッセージを削除しますか"
            action={`/admin/api/messages/${message.id}/delete`}
            label="削除する"
          >
            {message.state === 'done'
              ? '本文と記録を削除します。元に戻せません。'
              : '宛先の処理を中止します。返信は届きません。すでに行われた変更は戻りません。'}
          </Confirm>
        )}
      </div>
    </Page>
  );
}

const search = (request: Request) => new URL(request.url).search;

export const messageRoutes: RouteObject[] = [
  {
    path: '/admin/messages',
    loader: ({ request }) => get<MessagesData>(`/admin/api/messages${search(request)}`),
    element: <History />,
  },
  {
    path: '/admin/messages/:id',
    loader: ({ params }) => get<MessageData>(`/admin/api/messages/${encodeURIComponent(params.id ?? '')}`),
    element: <MessageDetail />,
  },
  {
    path: '/admin/inbox',
    loader: ({ request }) => get<InboxData>(`/admin/api/inbox${search(request)}`),
    element: <Inbox />,
  },
];
