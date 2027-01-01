import type { InboxRow, Scope, ShownMessage } from '../hub-types.ts';
import type { MessageSummary } from '../store-types.ts';
import { Attachments } from './file-views.tsx';
import { Icon } from './icons.tsx';
import { Modal, Page, ScopeFilter, type Shell, scopeName, scopeQuery, Tabs } from './layout.tsx';
import { Kind, party, Short, State, Time } from './view-common.tsx';

export const MessagesPage = ({
  shell,
  messages,
  scope,
}: {
  shell: Shell;
  messages: MessageSummary[];
  scope: Scope | null;
}) => (
  <Page
    shell={shell}
    here={{ section: 'history' }}
    title={scopeName(shell.nav, scope) ?? '履歴'}
    tools={scope === null ? undefined : <Tabs scope={scope} view="history" />}
  >
    <ScopeFilter nav={shell.nav} path="/admin/messages" scope={scope} />
    <section>
      {messages.length === 0 ? (
        <p>
          メッセージはありません。<a href="/admin/chat">チャット</a>から指示を送ると、ここに残ります。
        </p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>時刻</th>
              <th>送り主</th>
              <th>宛先</th>
              <th>種類</th>
              <th>状態</th>
            </tr>
          </thead>
          <tbody>
            {messages.map((m) => (
              <tr>
                <td data-label="時刻">
                  <a href={`/admin/messages/${m.id}`}>
                    <Short at={m.createdAt} />
                  </a>
                </td>
                <td data-label="送り主">{party(m.from)}</td>
                <td data-label="宛先">{party(m.to)}</td>
                <td data-label="種類">
                  <Kind kind={m.kind} ok={m.ok} />
                </td>
                <td data-label="状態">
                  <State state={m.state} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
    <p class="muted">直近の 100 件を表示します。完了したものは 30 日で削除されます。</p>
  </Page>
);

const INBOX: Record<InboxRow['status'], { label: string; tone: string }> = {
  queued: { label: '未着手', tone: 'warn' },
  running: { label: '対応中', tone: 'warn' },
  done: { label: '完了', tone: 'off' },
  failed: { label: '失敗', tone: 'bad' },
  cancelled: { label: '取り消し', tone: 'off' },
};

export const InboxPage = ({ shell, rows, scope }: { shell: Shell; rows: InboxRow[]; scope: Scope | null }) => (
  <Page
    shell={shell}
    here={{ section: 'inbox' }}
    title={scopeName(shell.nav, scope) ?? '受信箱'}
    tools={scope === null ? undefined : <Tabs scope={scope} view="inbox" />}
  >
    <ScopeFilter nav={shell.nav} path="/admin/inbox" scope={scope} />
    <section>
      {rows.length === 0 ? (
        <p>
          受信箱は空です。<a href="/admin/chat">チャット</a>で「あとで」を付けて送ると、ここに入ります。
        </p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>状態</th>
              <th>内容</th>
              <th>宛先</th>
              <th>送り主</th>
              <th>時刻</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr>
                <td data-label="状態">
                  <span class={`badge ${INBOX[row.status].tone}`}>{INBOX[row.status].label}</span>
                </td>
                <td data-label="内容">
                  <a href={`/admin/messages/${row.id}`}>{row.excerpt}</a>
                </td>
                <td data-label="宛先">{row.to}</td>
                <td data-label="送り主">{row.from}</td>
                <td data-label="時刻">
                  <Short at={row.createdAt} />
                </td>
                <td>
                  {(row.status === 'queued' || row.status === 'running') && (
                    <form method="post" action={`/admin/inbox/${row.id}/cancel${scopeQuery(scope)}`}>
                      <button type="submit" class="quiet sm">
                        取り消す
                      </button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
    <p class="muted">
      直近の 100 件を表示します。端末では <code>sympathy inbox</code> で取り出します。
    </p>
  </Page>
);

export const MessagePage = ({ shell, message }: { shell: Shell; message: ShownMessage }) => (
  <Page shell={shell} here={{ section: 'history' }} title="メッセージの詳細">
    <section>
      <dl>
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
              <a href={`/admin/messages/${message.replyTo}`}>{message.replyTo}</a>
            </dd>
          </>
        )}
        <dt>ID</dt>
        <dd>{message.id}</dd>
      </dl>
    </section>
    <section>
      <h2>本文</h2>
      <pre>{message.body}</pre>
    </section>
    {message.files.length > 0 && (
      <section>
        <h2>添付</h2>
        <Attachments files={message.files} preview={false} />
      </section>
    )}
    <p class="button-row">
      <a class="button quiet sm" href="/admin/messages">
        一覧に戻る
      </a>
      {shell.viewer.admin && (
        <button type="button" class="quiet sm remove" popovertarget="delete">
          <Icon name="trash" />
          削除…
        </button>
      )}
    </p>
    <Modal id="delete" title="このメッセージを削除しますか">
      <p>
        {message.state === 'done'
          ? '本文と記録を削除します。元に戻せません。'
          : '宛先の処理を中止します。返信は届きません。すでに行われた変更は戻りません。'}
      </p>
      <form class="modal-actions" method="post" action={`/admin/messages/${message.id}/delete`}>
        <button type="button" class="quiet" popovertarget="delete" popovertargetaction="hide">
          やめる
        </button>
        <button class="danger" type="submit">
          削除する
        </button>
      </form>
    </Modal>
  </Page>
);
