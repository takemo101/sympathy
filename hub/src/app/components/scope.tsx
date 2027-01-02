// ワークスペースとセッションの範囲：表示の切り替えと、全体の一覧の絞り込み
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { cn } from '@/lib/utils';
import type { Nav, Scope } from '../../hub-types.ts';
import { artifactsPath, chatPath, scopeQuery } from '../../paths.ts';
import { Page, useNav } from './layout.tsx';

const VIEWS = {
  chat: 'チャット',
  inbox: '受信箱',
  files: 'ファイル',
  artifacts: 'アーティファクト',
  history: '履歴',
} as const;

export type View = keyof typeof VIEWS;

/** URL の `?workspace=&session=`。値の確認はハブが行う（`/admin/api` に、同じ query を渡す） */
export function useScope(): Scope | null {
  const [params] = useSearchParams();
  const workspace = params.get('workspace');
  return workspace === null || workspace === '' ? null : { workspace, session: params.get('session') || null };
}

/** ワークスペースかセッションの中の、表示の切り替え */
export function Tabs({ scope, view }: { scope: Scope; view: View }) {
  const hrefs: Record<View, string> = {
    chat: chatPath(scope.workspace, scope.session),
    inbox: `/admin/inbox${scopeQuery(scope)}`,
    files: `/admin/files${scopeQuery(scope)}`,
    history: `/admin/messages${scopeQuery(scope)}`,
    // アーティファクトは、セッションではなくワークスペースのもの
    artifacts: artifactsPath(scope.workspace),
  };
  return (
    <nav className="order-1 flex max-w-full gap-1 overflow-x-auto md:order-none md:ml-auto" aria-label="表示の切り替え">
      {(['chat', 'inbox', 'files', 'artifacts', 'history'] as const).map((key) => (
        <Link
          key={key}
          to={hrefs[key]}
          aria-current={key === view ? 'page' : undefined}
          className="rounded-full px-2.5 py-1 text-xs whitespace-nowrap md:px-3 md:text-sm text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground aria-[current=page]:bg-accent aria-[current=page]:font-semibold aria-[current=page]:text-primary"
        >
          {VIEWS[key]}
        </Link>
      ))}
    </nav>
  );
}

const Chip = ({ to, on, children }: { to: string; on: boolean; children: ReactNode }) => (
  <Link
    to={to}
    aria-current={on ? 'page' : undefined}
    className={cn(
      'rounded-full border px-3 py-1 text-xs text-muted-foreground transition-colors [overflow-wrap:anywhere] hover:border-foreground/30 hover:text-foreground',
      on && 'border-transparent bg-foreground font-semibold text-background hover:text-background',
    )}
  >
    {children}
  </Link>
);

/** 全体の一覧を、ワークスペースとセッションで絞り込む */
function ScopeFilter({ path, scope }: { path: string; scope: Scope | null }) {
  const { nav } = useNav();
  const workspace = nav.workspaces.find((w) => w.id === scope?.workspace);
  return (
    <div className="mb-4 flex flex-col gap-2">
      <nav className="flex flex-wrap gap-2" aria-label="ワークスペースで絞り込む">
        <Chip to={path} on={scope === null}>
          すべて
        </Chip>
        {nav.workspaces.map((w) => (
          <Chip key={w.id} to={`${path}${scopeQuery({ workspace: w.id, session: null })}`} on={workspace === w}>
            {w.name}
          </Chip>
        ))}
      </nav>
      {workspace !== undefined && (
        <nav className="flex flex-wrap gap-2" aria-label="セッションで絞り込む">
          <Chip to={`${path}${scopeQuery({ workspace: workspace.id, session: null })}`} on={scope?.session === null}>
            全セッション
          </Chip>
          {workspace.sessions.map((s) => (
            <Chip
              key={s.id}
              to={`${path}${scopeQuery({ workspace: workspace.id, session: s.id })}`}
              on={scope?.session === s.id}
            >
              {s.title}
            </Chip>
          ))}
        </nav>
      )}
    </div>
  );
}

/** 絞り込んでいる範囲の名前 */
export function scopeName(nav: Nav, scope: Scope | null): string | undefined {
  const workspace = nav.workspaces.find((w) => w.id === scope?.workspace);
  if (scope?.session == null) return workspace?.name;
  return workspace?.sessions.find((s) => s.id === scope.session)?.title;
}

const LISTS = { history: '/admin/messages', inbox: '/admin/inbox', files: '/admin/files' } as const;

/** 全体の一覧の画面（履歴・受信箱・ファイル）。絞り込むと、その範囲の表示の切り替えが出る */
export function ScopedPage({ view, children }: { view: keyof typeof LISTS; children: ReactNode }) {
  const { nav } = useNav();
  const scope = useScope();
  return (
    <Page
      title={scopeName(nav, scope) ?? VIEWS[view]}
      tools={scope === null ? undefined : <Tabs scope={scope} view={view} />}
    >
      <ScopeFilter path={LISTS[view]} scope={scope} />
      {children}
    </Page>
  );
}
