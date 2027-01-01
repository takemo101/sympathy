import { OWNER } from '../../../shared/protocol.ts';
import { UNTITLED } from '../chat.ts';
import { previewKind } from '../files.ts';
import type { ChatLiveView, ChatView, SharedFile } from '../hub-types.ts';
import { formatSize } from '../size.ts';
import { formatAddress } from '../store-types.ts';
import { Alert, type ChatForm, type Current } from './chat-common.tsx';
import { Compose, SharedNames } from './chat-compose.tsx';
import { MemberActions, MemberModal, Members, ModelChoices, RulesModal } from './chat-members.tsx';
import { PendingList, Timeline } from './chat-timeline.tsx';
import { Icon } from './icons.tsx';
import { AppShell, Machines, Menu, Modal, NewSession, PeekClose, type Shell, scopeQuery, Tabs } from './layout.tsx';

/** 5 秒ごとの読み直しの応答 */
export const ChatLive = ({
  live,
  shared,
  session,
}: {
  live: ChatLiveView;
  shared: readonly SharedFile[];
  session: string;
}) => (
  <>
    <Members members={live.members} />
    <SharedNames files={shared} />
    <SharedList files={shared} insertable={live.members.length > 0} />
    <SessionFiles files={live.thread.files} />
    <Timeline thread={live.thread} />
    <PendingList session={session} items={live.thread.pending} />
    <Machines machines={live.machines} />
  </>
);

/** ワークスペースの共有ファイル（F31）。「添える」は、入力欄に `#名前` を足す */
const SharedList = ({ files, insertable }: { files: readonly SharedFile[]; insertable: boolean }) => (
  <ul class="shared-list" data-part="shared-list">
    {files.length === 0 ? (
      <li class="muted">まだありません。</li>
    ) : (
      files.map((file) => (
        <li>
          <a class="file-name" href={`/admin/files/${encodeURIComponent(file.fileId)}`} download={file.name}>
            <i aria-hidden="true">#</i>
            {file.name}
          </a>
          <small class="muted">
            版 {file.version}・{formatSize(file.size)}
          </small>
          {insertable && (
            <button type="button" class="quiet sm" data-insert={file.name} aria-label={`${file.name} を指示に添える`}>
              添える
            </button>
          )}
        </li>
      ))
    )}
  </ul>
);

/** このセッションに添えられたファイル */
const SessionFiles = ({ files }: { files: ChatLiveView['thread']['files'] }) => (
  <ul class="session-files" data-part="files">
    {files.length === 0 ? (
      <li class="muted">まだありません。</li>
    ) : (
      files.map((file) => {
        const href = `/admin/files/${encodeURIComponent(file.id)}`;
        const from = formatAddress(file.uploader);
        return (
          <li>
            {previewKind(file.type) === 'image' && <img src={href} alt="" loading="lazy" />}
            <a href={href} download={file.name}>
              {file.name}
            </a>
            <small class="muted">
              {formatSize(file.size)}・{from === OWNER ? 'あなた' : from}
            </small>
          </li>
        );
      })
    )}
  </ul>
);

/**
 * 右のパネル。このセッションの参加者・設定・ファイルをまとめる。設定はここに足す。
 * 狭い画面ではサイドピーク（`manual` なので、外の会話を操作しても閉じない）
 */
const Detail = ({
  current,
  thread,
  shared,
  admin,
}: {
  current: Current;
  thread: NonNullable<Current['thread']>;
  shared: readonly SharedFile[];
  admin: boolean;
}) => {
  const path = `/admin/chat/${current.workspace.id}/${thread.session.id}`;
  const { talk } = thread.session;
  return (
    <aside class="detail" id="detail" popover="manual" aria-label="参加者・設定・ファイル">
      <PeekClose target="detail" />
      <section>
        <h2>
          参加者<span class="count">{current.members.length}</span>
        </h2>
        <Members members={current.members} />
        <MemberActions current={current} />
        {current.workspace.instructions !== '' && <p class="muted instructions">{current.workspace.instructions}</p>}
      </section>
      {current.members.length > 0 && (
        <section>
          <h2>モデルと思考の深さ</h2>
          {/* 選ぶとすぐ保存する（スクリプトがなければ、ボタンで） */}
          <form method="post" action={`${path}/models`} data-autosubmit>
            {current.members.map((member) => {
              const override = thread.models[member.address];
              const inherited = (value: string) => (value === '' ? 'エージェントの既定' : `ワークスペース（${value}）`);
              return (
                <fieldset class="pick-model" disabled={!member.mine}>
                  <legend>{member.address}</legend>
                  <input type="hidden" name="member" value={member.address} />
                  <ModelChoices
                    address={member.address}
                    options={current.options[member.address]}
                    model={override?.model ?? ''}
                    effort={override?.effort ?? ''}
                    fallback={{ model: inherited(member.rules.model), effort: inherited(member.rules.effort) }}
                  />
                </fieldset>
              );
            })}
            <button type="submit" class="quiet sm">
              このセッションに適用
            </button>
          </form>
          <p class="muted">このセッションの次の依頼から使います。</p>
        </section>
      )}
      <section>
        <h2 id="talk-title">端末どうしの会話</h2>
        <form method="post" action={`${path}/talk`}>
          <input type="hidden" name="talk" value={talk ? 'off' : 'on'} />
          <button
            type="submit"
            class="switch"
            role="switch"
            aria-checked={talk ? 'true' : 'false'}
            aria-labelledby="talk-title"
          >
            <span aria-hidden="true" />
            {talk ? 'オン' : 'オフ'}
          </button>
        </form>
        <p class="muted">
          {talk
            ? 'エージェントどうしで相談できます。利用枠を使います（1 回の指示につき依頼 20 件まで）。'
            : 'エージェントはあなたにだけ返信します。'}
        </p>
      </section>
      <section>
        <h2>アーティファクト</h2>
        {current.artifacts.length === 0 ? (
          <p class="muted">会話の HTML は「保存」で追加できます。</p>
        ) : (
          <ul class="plain">
            {current.artifacts.slice(0, 5).map((a) => (
              <li>
                <a href={`/admin/artifacts/${a.id}`}>{a.name}</a>
                <span class="muted">版 {a.version}</span>
              </li>
            ))}
          </ul>
        )}
        <a
          class="button ghost sm"
          href={`/admin/artifacts${scopeQuery({ workspace: current.workspace.id, session: null })}`}
        >
          すべて見る
          <Icon name="chevron" />
        </a>
      </section>
      <section>
        <h2>ファイル</h2>
        <h3>共有ファイル</h3>
        <SharedList files={shared} insertable={current.members.length > 0} />
        <h3>このセッションの添付</h3>
        <SessionFiles files={thread.files} />
        <a
          class="button ghost sm"
          href={`/admin/files${scopeQuery({ workspace: current.workspace.id, session: thread.session.id })}`}
        >
          すべて見る
          <Icon name="chevron" />
        </a>
      </section>
      <section>
        <h2>このセッション</h2>
        <div class="button-row">
          <button type="button" class="quiet sm" popovertarget="rename">
            <Icon name="pencil" />
            名前を変更
          </button>
          {admin && (
            <button type="button" class="quiet sm remove" popovertarget="delete">
              <Icon name="trash" />
              削除…
            </button>
          )}
        </div>
      </section>
    </aside>
  );
};

const DeleteModal = ({
  kind,
  name,
  action,
  impact,
}: {
  kind: 'ワークスペース' | 'セッション';
  name: string;
  action: string;
  impact: Current['impact'];
}) => (
  <Modal id="delete" title={`この${kind}を削除しますか`}>
    <p>
      「{name}」の{kind === 'ワークスペース' && 'すべてのセッションと'}発言 {impact.messages}{' '}
      件を消します。元に戻せません。
    </p>
    <ul class="effects">
      {impact.open > 0 && (
        <li>
          <b>処理中・順番待ちの {impact.open} 件は中止します。</b>すでに行われた変更は戻りません。
        </li>
      )}
      {impact.files > 0 && <li>添付ファイルも削除されます（端末に保存した分は残ります）。</li>}
      {kind === 'ワークスペース' && <li>共有ファイルも削除されます。</li>}
      <li>端末とプロジェクトの登録は残ります。</li>
    </ul>
    <form method="post" action={action}>
      <div class="modal-actions">
        <button type="button" class="quiet" popovertarget="delete" popovertargetaction="hide">
          やめる
        </button>
        <button type="submit" class="danger">
          削除する
        </button>
      </div>
    </form>
  </Modal>
);

/** 名前の変更。ID は、調べものや問い合わせで指せるように出す */
const RenameModal = ({
  kind,
  action,
  id,
  value,
  error,
  back,
  admin,
}: {
  kind: 'ワークスペース' | 'セッション';
  action: string;
  admin: boolean;
  id: string;
  value: string;
  error: string | undefined;
  back: string;
}) => (
  <Modal id="rename" title={`${kind}の名前を変更`} error={error} back={back}>
    <form method="post" action={action}>
      <label for="rename-name">名前</label>
      <input id="rename-name" name="name" value={value} maxlength={80} required autofocus />
      <p class="muted ident">
        {kind} ID：<code>{id}</code>
      </p>
      <div class="modal-actions">
        {admin && (
          <button type="button" class="quiet remove" popovertarget="delete">
            <Icon name="trash" />
            削除…
          </button>
        )}
        <button type="submit">保存</button>
      </div>
    </form>
  </Modal>
);

const RenameButton = () => (
  <button type="button" class="ghost square rename" popovertarget="rename" aria-label="名前を変更" title="名前を変更">
    <Icon name="pencil" />
  </button>
);

const Steps = ({ view, shell }: { view: ChatView; shell: Shell }) => {
  if (shell.nav.machines.length === 0) {
    return (
      <section>
        <h2>端末を追加しましょう</h2>
        <p>エージェントを動かす Mac を追加します。</p>
        <p>
          <a class="button sm" href="/admin/machines">
            端末を追加
          </a>
        </p>
      </section>
    );
  }
  return (
    <section class="narrow">
      <div class="section-head">
        <h2>
          {view.workspaces.length === 0 && shell.viewer.admin ? 'ワークスペースを作りましょう' : 'ワークスペース'}
        </h2>
        {shell.viewer.admin && (
          <button type="button" class="sm" popovertarget="new-workspace">
            <Icon name="plus" />
            新しいワークスペース
          </button>
        )}
      </div>
      <p class="muted">
        {shell.viewer.admin
          ? 'プロジェクトごとに作り、セッションで指示を送ります。'
          : view.workspaces.length === 0
            ? '参加しているワークスペースはありません。'
            : '自分の端末は「参加者」から追加できます。'}
      </p>
      {view.workspaces.length > 0 && (
        <ul class="cards">
          {view.workspaces.map((w) => (
            <li>
              <a href={`/admin/chat/${w.id}`}>
                <span class="title">{w.name}</span>
                <Icon name="chevron" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

export const ChatPage = ({
  shell,
  view,
  shared,
  form,
}: {
  shell: Shell;
  view: ChatView;
  shared: readonly SharedFile[];
  form: ChatForm;
}) => {
  const { current } = view;
  const thread = current?.thread ?? null;
  const here = {
    section: 'chat' as const,
    workspace: current?.workspace.id,
    session: thread?.session.id,
  };
  // 失敗して出し直したモーダルを閉じるときに戻る、いまの画面
  const back =
    current === null
      ? '/admin/chat'
      : `/admin/chat/${current.workspace.id}${thread === null ? '' : `/${thread.session.id}`}`;
  const modals =
    current === null ? null : (
      <>
        <MemberModal current={current} error={form.memberError} back={back} admin={shell.viewer.admin} />
        {current.members.length > 0 && (
          <RulesModal current={current} error={form.rulesError} back={back} admin={shell.viewer.admin} />
        )}
        <RenameModal
          kind={thread === null ? 'ワークスペース' : 'セッション'}
          action={`${back}/title`}
          id={thread === null ? current.workspace.id : thread.session.id}
          value={
            thread === null ? current.workspace.name : thread.session.title === UNTITLED ? '' : thread.session.title
          }
          error={form.renameError}
          back={back}
          admin={shell.viewer.admin}
        />
        <DeleteModal
          kind={thread === null ? 'ワークスペース' : 'セッション'}
          name={thread === null ? current.workspace.name : thread.session.title}
          action={`${back}/delete`}
          impact={current.impact}
        />
      </>
    );
  if (current === null || thread === null) {
    return (
      <AppShell
        shell={shell}
        here={here}
        title={current?.workspace.name ?? 'チャット'}
        workspaceError={form.workspaceError}
      >
        <header class="bar">
          <Menu />
          <h1>{current?.workspace.name ?? 'チャット'}</h1>
          {current !== null && shell.viewer.admin && <RenameButton />}
          {current !== null && <Tabs scope={{ workspace: current.workspace.id, session: null }} view="chat" />}
        </header>
        <div class="scroll">
          <div class="page">
            {current === null ? (
              <Steps view={view} shell={shell} />
            ) : (
              <div class="narrow">
                <section>
                  <div class="section-head">
                    <h2>
                      参加者<span class="count">{current.members.length}</span>
                    </h2>
                    <MemberActions current={current} />
                  </div>
                  <Members members={current.members} />
                </section>
                <section>
                  <div class="section-head">
                    <h2>
                      セッション<span class="count">{current.sessions.length}</span>
                    </h2>
                    <NewSession workspace={current.workspace.id} label="新しいセッション" />
                  </div>
                  {current.sessions.length === 0 && <p class="muted">セッションを作ると、指示を送れます。</p>}
                  <Alert text={form.sessionError} />
                  {current.sessions.length > 0 && (
                    <ul class="cards">
                      {current.sessions.map((session) => (
                        <li>
                          <a href={`/admin/chat/${current.workspace.id}/${session.id}`}>
                            <span class="title">{session.title}</span>
                            {session.talk && <span class="badge warn">会話オン</span>}
                            <Icon name="chevron" />
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            )}
          </div>
        </div>
        {modals}
      </AppShell>
    );
  }
  return (
    <AppShell
      shell={shell}
      here={here}
      title={thread.session.title}
      script="chat"
      aside={<Detail current={current} thread={thread} shared={shared} admin={shell.viewer.admin} />}
    >
      <header class="bar">
        <Menu />
        <h1>{thread.session.title}</h1>
        <RenameButton />
        <a class="muted" href={`/admin/chat/${current.workspace.id}`}>
          {current.workspace.name}
        </a>
        <Tabs scope={{ workspace: current.workspace.id, session: thread.session.id }} view="chat" />
        <button id="fold" class="ghost sm" type="button" hidden>
          <Icon name="fold" />
          やりとりを畳む・開く
        </button>
        <button
          type="button"
          class="ghost square detail-toggle"
          popovertarget="detail"
          aria-label={thread.session.talk ? '参加者・設定（会話オン）' : '参加者・設定'}
          title="参加者・設定"
        >
          <Icon name="panelRight" />
          {thread.session.talk && <span class="dot warn" />}
        </button>
      </header>
      <div id="live" class="scroll chat-log">
        <Timeline thread={thread} />
        <PendingList session={back} items={thread.pending} />
      </div>
      {/* 末尾から離れている間だけ、スクリプトが出す */}
      <div class="jump-anchor">
        <button type="button" class="quiet sm jump" hidden>
          <Icon name="down" />
          <span aria-live="polite">最新へ</span>
        </button>
      </div>
      <Compose current={current} shared={shared} form={form} />
      {modals}
    </AppShell>
  );
};
