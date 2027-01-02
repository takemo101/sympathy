// 会話の画面：入口・ワークスペース・セッションと、読み直しの応答
import type { ChatLiveView, ChatView } from '../hub-types.ts';
import type { ChatForm, Current } from './chat-common.tsx';
import { Compose, SharedNames } from './chat-compose.tsx';
import { Detail, SessionFiles, SharedList } from './chat-detail.tsx';
import { MemberActions, Members } from './chat-members.tsx';
import { ChatModals } from './chat-modals.tsx';
import { PendingList, Timeline } from './chat-timeline.tsx';
import { Icon } from './icons.tsx';
import { AppShell, Machines, Menu, NewSession, type Shell } from './layout.tsx';
import { chatPath } from '../paths.ts';
import { Tabs } from './scope.tsx';
import { Alert } from './view-common.tsx';

/** 5 秒ごとの読み直しの応答 */
export const ChatLive = ({ live, session }: { live: ChatLiveView; session: string }) => (
  <>
    <Members members={live.members} />
    <SharedNames files={live.thread.shared} />
    <SharedList files={live.thread.shared} insertable={live.members.length > 0} />
    <SessionFiles files={live.thread.files} />
    <Timeline thread={live.thread} />
    <PendingList session={session} items={live.thread.pending} />
    <Machines machines={live.machines} />
  </>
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
              <a href={chatPath(w.id)}>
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

/** ワークスペースを開いていないときの入口 */
const ChatHome = ({ shell, view, form }: { shell: Shell; view: ChatView; form: ChatForm }) => (
  <AppShell shell={shell} here={{ section: 'chat' }} title="チャット" workspaceError={form.workspaceError}>
    <header class="bar">
      <Menu />
      <h1>チャット</h1>
    </header>
    <div class="scroll">
      <div class="page">
        <Steps view={view} shell={shell} />
      </div>
    </div>
  </AppShell>
);

const WorkspacePage = ({ shell, current, form }: { shell: Shell; current: Current; form: ChatForm }) => {
  const { workspace } = current;
  return (
    <AppShell
      shell={shell}
      here={{ section: 'chat', workspace: workspace.id }}
      title={workspace.name}
      workspaceError={form.workspaceError}
    >
      <header class="bar">
        <Menu />
        <h1>{workspace.name}</h1>
        {shell.viewer.admin && <RenameButton />}
        <Tabs scope={{ workspace: workspace.id, session: null }} view="chat" />
      </header>
      <div class="scroll">
        <div class="page">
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
                <NewSession workspace={workspace.id} label="新しいセッション" />
              </div>
              {current.sessions.length === 0 && <p class="muted">セッションを作ると、指示を送れます。</p>}
              <Alert text={form.sessionError} />
              {current.sessions.length > 0 && (
                <ul class="cards">
                  {current.sessions.map((session) => (
                    <li>
                      <a href={chatPath(workspace.id, session.id)}>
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
        </div>
      </div>
      <ChatModals current={current} form={form} admin={shell.viewer.admin} />
    </AppShell>
  );
};

const SessionPage = ({
  shell,
  current,
  thread,
  form,
}: {
  shell: Shell;
  current: Current;
  thread: NonNullable<Current['thread']>;
  form: ChatForm;
}) => {
  const { workspace } = current;
  return (
    <AppShell
      shell={shell}
      here={{ section: 'chat', workspace: workspace.id, session: thread.session.id }}
      title={thread.session.title}
      script="chat"
      aside={<Detail current={current} thread={thread} admin={shell.viewer.admin} />}
    >
      <header class="bar">
        <Menu />
        <h1>{thread.session.title}</h1>
        <RenameButton />
        <a class="muted" href={chatPath(workspace.id)}>
          {workspace.name}
        </a>
        <button
          id="fold"
          class="ghost square"
          type="button"
          aria-label="やりとりを畳む・開く"
          title="やりとりを畳む・開く"
          hidden
        >
          <Icon name="fold" />
        </button>
        <Tabs scope={{ workspace: workspace.id, session: thread.session.id }} view="chat" />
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
        <PendingList session={chatPath(workspace.id, thread.session.id)} items={thread.pending} />
      </div>
      {/* 末尾から離れている間だけ、スクリプトが出す */}
      <div class="jump-anchor">
        <button type="button" class="quiet sm jump" hidden>
          <Icon name="down" />
          <span aria-live="polite">最新へ</span>
        </button>
      </div>
      <Compose current={current} shared={thread.shared} form={form} />
      <ChatModals current={current} form={form} admin={shell.viewer.admin} />
    </AppShell>
  );
};

export const ChatPage = ({ shell, view, form }: { shell: Shell; view: ChatView; form: ChatForm }) => {
  const { current } = view;
  if (current === null) return <ChatHome shell={shell} view={view} form={form} />;
  if (current.thread === null) return <WorkspacePage shell={shell} current={current} form={form} />;
  return <SessionPage shell={shell} current={current} thread={current.thread} form={form} />;
};
