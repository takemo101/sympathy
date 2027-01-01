// ワークスペースとセッションの範囲：表示の切り替えと、全体の一覧の絞り込み
import type { PropsWithChildren } from 'hono/jsx';
import type { Nav, Scope } from '../hub-types.ts';
import { Page, type Shell } from './layout.tsx';
import { chatPath, scopeQuery } from './paths.ts';
import { ariaCurrent } from './view-common.tsx';

const VIEWS = {
  chat: 'チャット',
  inbox: '受信箱',
  files: 'ファイル',
  artifacts: 'アーティファクト',
  history: '履歴',
} as const;

/** ワークスペースかセッションの中の、表示の切り替え */
export const Tabs = ({ scope, view }: { scope: Scope; view: keyof typeof VIEWS }) => {
  const hrefs = {
    chat: chatPath(scope.workspace, scope.session),
    inbox: `/admin/inbox${scopeQuery(scope)}`,
    files: `/admin/files${scopeQuery(scope)}`,
    history: `/admin/messages${scopeQuery(scope)}`,
    // アーティファクトは、セッションではなくワークスペースのもの
    artifacts: `/admin/artifacts${scopeQuery({ workspace: scope.workspace, session: null })}`,
  };
  return (
    <nav class="tabs" aria-label="表示の切り替え">
      {(['chat', 'inbox', 'files', 'artifacts', 'history'] as const).map((key) => (
        <a href={hrefs[key]} aria-current={ariaCurrent(key === view)}>
          {VIEWS[key]}
        </a>
      ))}
    </nav>
  );
};

/** 全体の一覧を、ワークスペースとセッションで絞り込む */
const ScopeFilter = ({ nav, path, scope }: { nav: Nav; path: string; scope: Scope | null }) => {
  const workspace = nav.workspaces.find((w) => w.id === scope?.workspace);
  return (
    <div class="scopes">
      <nav aria-label="ワークスペースで絞り込む">
        <a href={path} aria-current={ariaCurrent(scope === null)}>
          すべて
        </a>
        {nav.workspaces.map((w) => (
          <a
            href={`${path}${scopeQuery({ workspace: w.id, session: null })}`}
            aria-current={ariaCurrent(workspace === w)}
          >
            {w.name}
          </a>
        ))}
      </nav>
      {workspace !== undefined && (
        <nav aria-label="セッションで絞り込む">
          <a
            href={`${path}${scopeQuery({ workspace: workspace.id, session: null })}`}
            aria-current={ariaCurrent(scope?.session === null)}
          >
            全セッション
          </a>
          {workspace.sessions.map((s) => (
            <a
              href={`${path}${scopeQuery({ workspace: workspace.id, session: s.id })}`}
              aria-current={ariaCurrent(scope?.session === s.id)}
            >
              {s.title}
            </a>
          ))}
        </nav>
      )}
    </div>
  );
};

/** 絞り込んでいる範囲の名前 */
export function scopeName(nav: Nav, scope: Scope | null): string | undefined {
  const workspace = nav.workspaces.find((w) => w.id === scope?.workspace);
  if (scope?.session == null) return workspace?.name;
  return workspace?.sessions.find((s) => s.id === scope.session)?.title;
}

const LISTS = { history: '/admin/messages', inbox: '/admin/inbox', files: '/admin/files' } as const;

/** 全体の一覧の画面（履歴・受信箱・ファイル）。絞り込むと、その範囲の表示の切り替えが出る */
export const ScopedPage = ({
  shell,
  view,
  scope,
  script,
  children,
}: PropsWithChildren<{ shell: Shell; view: keyof typeof LISTS; scope: Scope | null; script?: string }>) => (
  <Page
    shell={shell}
    here={{ section: view }}
    title={scopeName(shell.nav, scope) ?? VIEWS[view]}
    tools={scope === null ? undefined : <Tabs scope={scope} view={view} />}
    script={script}
  >
    <ScopeFilter nav={shell.nav} path={LISTS[view]} scope={scope} />
    {children}
  </Page>
);
