// 会話の画面：入口・ワークスペース・セッション
import { ChevronRight, ChevronsDownUp, Pencil, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, type LoaderFunctionArgs, type RouteObject, useLoaderData, useRevalidator } from 'react-router';
import { apiPath } from '@/components/chat/api-path';
import { Composer, type ComposerHandle } from '@/components/chat/composer';
import { Detail } from '@/components/chat/detail';
import { ChatLog } from '@/components/chat/log';
import { MemberActions, Members } from '@/components/chat/members';
import { ChatModals, type Current, type Shown } from '@/components/chat/modals';
import { PendingList, Timeline } from '@/components/chat/timeline';
import { useLive } from '@/components/chat/use-live';
import { Muted, Section, ToneBadge } from '@/components/common';
import { Page, useNav } from '@/components/layout';
import { Tabs } from '@/components/scope';
import { NewSession, NewWorkspace } from '@/components/sidebar';
import { Button } from '@/components/ui/button';
import { get } from '@/lib/api';
import { OWNER } from '../../../../shared/protocol.ts';
import type { ChatThread, ChatView } from '../../hub-types.ts';
import { chatPath } from '../../paths.ts';
import { formatAddress } from '../../store-types.ts';

const Cards = ({ items }: { items: readonly { id: string; to: string; title: string; talk?: boolean }[] }) => (
  <ul className="divide-y overflow-hidden rounded-xl border">
    {items.map((item) => (
      <li key={item.id}>
        <Link to={item.to} className="flex items-center gap-3 px-4 py-3 [overflow-wrap:anywhere] hover:bg-muted">
          <span className="min-w-0 flex-1 font-semibold">{item.title}</span>
          {item.talk && <ToneBadge tone="warn">会話オン</ToneBadge>}
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        </Link>
      </li>
    ))}
  </ul>
);

/** ワークスペースを開いていないときの入口 */
const Home = ({ view }: { view: ChatView }) => {
  const { nav, viewer } = useNav();
  const empty = view.workspaces.length === 0;
  return (
    <Page title="チャット">
      {nav.machines.length === 0 ? (
        <Section title="端末を追加しましょう">
          <p className="mb-3">エージェントを動かす Mac を追加します。</p>
          <Button asChild size="sm">
            <Link to="/admin/machines">端末を追加</Link>
          </Button>
        </Section>
      ) : (
        <div className="max-w-2xl">
          <Section
            title={empty && viewer.admin ? 'ワークスペースを作りましょう' : 'ワークスペース'}
            tools={
              viewer.admin && (
                <NewWorkspace
                  trigger={
                    <Button size="sm">
                      <Plus />
                      新しいワークスペース
                    </Button>
                  }
                />
              )
            }
          >
            <Muted className="mb-3">
              {viewer.admin
                ? 'プロジェクトごとに作り、セッションで指示を送ります。'
                : empty
                  ? '参加しているワークスペースはありません。'
                  : '自分の端末は「参加者」から追加できます。'}
            </Muted>
            {!empty && <Cards items={view.workspaces.map((w) => ({ id: w.id, to: chatPath(w.id), title: w.name }))} />}
          </Section>
        </div>
      )}
    </Page>
  );
};

const RenameButton = ({ onClick }: { onClick: () => void }) => (
  <Button
    variant="ghost"
    size="icon-sm"
    className="shrink-0 text-muted-foreground"
    aria-label="名前を変更"
    title="名前を変更"
    onClick={onClick}
  >
    <Pencil />
  </Button>
);

const WorkspacePage = ({ current }: { current: Current }) => {
  const { admin } = useNav().viewer;
  const [shown, show] = useState<Shown | null>(null);
  const { workspace, members, sessions } = current;
  return (
    <Page
      title={workspace.name}
      tools={
        <>
          {admin && <RenameButton onClick={() => show('rename')} />}
          <Tabs scope={{ workspace: workspace.id, session: null }} view="chat" />
        </>
      }
    >
      <div className="max-w-2xl">
        <Section title="参加者" count={members.length} tools={<MemberActions members={members} open={show} />}>
          <Members members={members} bordered />
        </Section>
        <Section
          title="セッション"
          count={sessions.length}
          tools={<NewSession workspace={workspace.id} label="新しいセッション" />}
        >
          {sessions.length === 0 ? (
            <Muted>セッションを作ると、指示を送れます。</Muted>
          ) : (
            <Cards
              items={sessions.map((s) => ({
                id: s.id,
                to: chatPath(workspace.id, s.id),
                title: s.title,
                talk: s.talk,
              }))}
            />
          )}
        </Section>
      </div>
      <ChatModals current={current} admin={admin} shown={shown} show={show} />
    </Page>
  );
};

const SessionPage = ({ view, current, loaded }: { view: ChatView; current: Current; loaded: ChatThread }) => {
  const { nav, viewer } = useNav();
  const { revalidate } = useRevalidator();
  const [shown, show] = useState<Shown | null>(null);
  const composer = useRef<ComposerHandle>(null);
  const log = useRef<HTMLDivElement>(null);
  const { workspace } = current;
  const path = chatPath(workspace.id, loaded.session.id);
  const live = useLive(path, view);
  const thread = live?.thread ?? loaded;
  const members = live?.members ?? current.members;
  const latest: Current = { ...current, members };
  const { title, talk } = thread.session;

  // 左のメニューの端末の状態が変わっていたら、読み直す
  const machines = live === null ? null : JSON.stringify(live.machines);
  const listed = JSON.stringify(nav.machines);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 読み直した値が変わったときだけ比べる
  useEffect(() => {
    if (machines !== null && machines !== listed) void revalidate();
  }, [machines]);

  // 端末どうしの発言があるときだけ、まとめて畳めるようにする
  const foldable = thread.messages.some((m) => formatAddress(m.from) !== OWNER && formatAddress(m.to) !== OWNER);
  /** 端末どうしのやりとりを、まとめて畳む・開く */
  const fold = () => {
    const folds = [...(log.current?.querySelectorAll('details') ?? [])];
    const open = !folds.some((details) => details.open);
    for (const details of folds) details.open = open;
  };

  return (
    <Page
      title={title}
      fill
      dot={talk}
      panelLabel={talk ? '参加者・設定（会話オン）' : '参加者・設定'}
      heading={
        <div className="flex min-w-0 items-center gap-2">
          <Link
            to={chatPath(workspace.id)}
            className="min-w-0 shrink text-sm text-muted-foreground [overflow-wrap:anywhere] hover:text-foreground max-md:hidden"
          >
            {workspace.name}
          </Link>
          <span aria-hidden="true" className="text-muted-foreground/50 max-md:hidden">
            /
          </span>
          <h1 className="min-w-0 truncate text-lg font-bold tracking-tight [font-feature-settings:'palt']">{title}</h1>
          <RenameButton onClick={() => show('rename')} />
        </div>
      }
      tools={
        <>
          <Tabs scope={{ workspace: workspace.id, session: thread.session.id }} view="chat" />
          {foldable && (
            <Button
              variant="outline"
              size="sm"
              aria-label="やりとりを畳む・開く"
              title="端末どうしのやりとりを、まとめて畳む・開く"
              onClick={fold}
              className="order-1 md:order-none"
            >
              <ChevronsDownUp />
              <span className="max-lg:sr-only">やりとりを畳む・開く</span>
            </Button>
          )}
        </>
      }
      aside={
        <Detail
          current={latest}
          thread={thread}
          admin={viewer.admin}
          open={show}
          insert={(name) => composer.current?.insert(name)}
        />
      }
    >
      <ChatLog ref={log} messages={thread.messages}>
        <Timeline thread={thread} />
        <PendingList session={path} items={thread.pending} />
      </ChatLog>
      {members.length === 0 ? (
        <div className="border-t px-3 py-4 md:px-6">
          <div className="mx-auto w-full max-w-4xl">
            <p className="mb-2">指示を送るには、参加する宛先を選んでください。</p>
            <Button onClick={() => show('members')}>参加者を追加</Button>
          </div>
        </div>
      ) : (
        <Composer
          ref={composer}
          path={path}
          members={members}
          shared={thread.shared}
          working={new Set(thread.pending.map((p) => p.address))}
        />
      )}
      <ChatModals current={latest} admin={viewer.admin} shown={shown} show={show} />
    </Page>
  );
};

function ChatScreen() {
  const view = useLoaderData() as ChatView;
  const { current } = view;
  if (current === null) return <Home view={view} />;
  const { thread } = current;
  // 別のワークスペースやセッションへ移ったら、打ちかけや開いた状態を持ち越さない
  if (thread === null) return <WorkspacePage key={current.workspace.id} current={current} />;
  return <SessionPage key={thread.session.id} view={view} current={current} loaded={thread} />;
}

const loader = ({ params }: LoaderFunctionArgs) =>
  get<ChatView>(
    params.workspace === undefined ? '/admin/api/chat' : apiPath(chatPath(params.workspace, params.session)),
  );

export const chatRoutes: RouteObject[] = [
  { path: '/admin/chat', loader, element: <ChatScreen /> },
  { path: '/admin/chat/:workspace', loader, element: <ChatScreen /> },
  { path: '/admin/chat/:workspace/:session', loader, element: <ChatScreen /> },
];
