// どの画面も使う外枠：左の常設のサイドバー（狭い画面では引き出し）と本文
import { raw } from 'hono/html';
import type { Child, PropsWithChildren } from 'hono/jsx';
import type { LinkState, MachineState, Nav, Scope } from '../hub-types.ts';
import { Icon } from './icons.tsx';
import { STYLE } from './style.ts';

export interface Shell {
  readonly nonce: string;
  readonly nav: Nav;
  /** `team` は、招待した人も使うハブ */
  readonly viewer: { readonly admin: boolean; readonly team: boolean; readonly email: string | null };
}

/** いま見ている場所（サイドバーの印） */
export interface Here {
  readonly section?: 'chat' | 'machines' | 'inbox' | 'history' | 'files' | 'people';
  readonly workspace?: string;
  readonly session?: string;
}

export const LINK: Record<LinkState, { label: string; tone: string }> = {
  online: { label: '接続中', tone: 'ok' },
  stale: { label: '応答なし', tone: 'bad' },
  offline: { label: '切断', tone: 'off' },
};

export const Document = ({
  nonce,
  title,
  refresh,
  script,
  side,
  children,
}: PropsWithChildren<{ nonce: string; title: string; refresh?: number; script?: string; side?: boolean }>) => (
  <>
    {raw('<!DOCTYPE html>')}
    <html lang="ja">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        {refresh !== undefined && <meta http-equiv="refresh" content={String(refresh)} />}
        <title>{`${title} - sympathy`}</title>
        <style nonce={nonce}>{raw(STYLE)}</style>
        {/* 描く前に配色と幅を当てるので、module にしない */}
        <script src="/static/theme.js" />
        {side && <script src="/static/side.js" />}
        {script !== undefined && <script type="module" src={`/static/${script}.js`} />}
      </head>
      <body>{children}</body>
    </html>
  </>
);

export const Machines = ({ machines }: { machines: readonly MachineState[] }) => (
  <ul class="machines" data-part="machines">
    {machines.length === 0 && (
      <li>
        <a href="/admin/machines">端末を追加する</a>
      </li>
    )}
    {machines.map((m) => (
      <li>
        <a href="/admin">
          <span class={`dot ${m.busy ? 'warn' : LINK[m.link].tone}`} />
          <span class="name">{m.name}</span>
          <small>{m.busy ? '処理中' : LINK[m.link].label}</small>
        </a>
      </li>
    ))}
  </ul>
);

const current = (on: boolean) => (on ? 'page' : undefined);

/** サイドピークを閉じる。広い画面では出さない */
export const PeekClose = ({ target }: { target: 'side' | 'detail' }) => (
  <button
    type="button"
    class="close square peek-close"
    popovertarget={target}
    popovertargetaction="hide"
    aria-label="閉じる"
  >
    <Icon name="close" />
  </button>
);

const Sidebar = ({ nav, here, viewer }: { nav: Nav; here: Here; viewer: Shell['viewer'] }) => (
  // 右のパネルと同じ：広い画面では常設し、狭い画面ではサイドピーク
  <nav class="side" id="side" popover="manual" aria-label="移動">
    <PeekClose target="side" />
    <a class="brand" href="/admin/chat">
      sympathy
    </a>
    <div class="side-scroll">
      <h2>
        <a href="/admin/chat" aria-current={current(here.section === 'chat' && here.workspace === undefined)}>
          ワークスペース
        </a>
      </h2>
      <ul class="tree">
        {nav.workspaces.map((w) => (
          <li>
            <a
              class="workspace"
              href={`/admin/chat/${w.id}`}
              aria-current={current(here.workspace === w.id && here.session === undefined)}
            >
              {w.name}
            </a>
            <ul>
              {w.sessions.map((s) => (
                <li>
                  <a href={`/admin/chat/${w.id}/${s.id}`} aria-current={current(here.session === s.id)}>
                    {s.title}
                  </a>
                </li>
              ))}
              {here.workspace === w.id && (
                <li>
                  <NewSession workspace={w.id} label="セッション" quiet />
                </li>
              )}
            </ul>
          </li>
        ))}
      </ul>
      {viewer.admin && (
        <button type="button" class="ghost sm new" popovertarget="new-workspace">
          <Icon name="plus" />
          新しいワークスペース
        </button>
      )}
      <h2>端末の状態</h2>
      <Machines machines={nav.machines} />
    </div>
    <div class="side-foot">
      {/* このブラウザの配色。スクリプト（theme.js）がなければ、システムの設定のまま */}
      <fieldset class="theme" aria-label="配色" hidden>
        <button type="button" data-theme-set="light" aria-pressed="false">
          <Icon name="sun" />
          ライト
        </button>
        <button type="button" data-theme-set="dark" aria-pressed="false">
          <Icon name="moon" />
          ダーク
        </button>
        <button type="button" data-theme-set="system" aria-pressed="true">
          <Icon name="monitor" />
          自動
        </button>
      </fieldset>
      <a href="/admin" aria-current={current(here.section === 'machines')}>
        端末
      </a>
      <a href="/admin/inbox" aria-current={current(here.section === 'inbox')}>
        受信箱
      </a>
      <a href="/admin/messages" aria-current={current(here.section === 'history')}>
        履歴
      </a>
      <a href="/admin/files" aria-current={current(here.section === 'files')}>
        ファイル
      </a>
      {viewer.team && viewer.admin && (
        <a href="/admin/people" aria-current={current(here.section === 'people')}>
          メンバー
        </a>
      )}
      {viewer.team ? (
        // 招待した人も使うハブでは、いま誰で開いているかを出す
        <p class="who">
          <span title={viewer.email ?? undefined}>{viewer.email}</span>
          <a href="/cdn-cgi/access/logout">ログアウト</a>
        </p>
      ) : (
        <form method="post" action="/admin/logout">
          <button class="link" type="submit">
            ログアウト
          </button>
        </form>
      )}
    </div>
  </nav>
);

/**
 * 入力と確認は、このモーダルで出す。`popover` なので、スクリプトなしで開閉できる。
 * 送信に失敗して出し直すとき（`error`）や、URL で開くとき（`open`）は、開いた状態で描き、閉じると `back` へ戻る
 */
export const Modal = ({
  id,
  title,
  error,
  open = error !== undefined,
  back,
  children,
}: PropsWithChildren<{ id: string; title: string; error?: string | undefined; open?: boolean; back?: string }>) => (
  <dialog id={id} class="modal" aria-labelledby={`${id}-title`} {...(open ? { open: true } : { popover: 'auto' })}>
    <header>
      <h2 id={`${id}-title`}>{title}</h2>
      {open ? (
        <a class="button close square" href={back} aria-label="閉じる">
          <Icon name="close" />
        </a>
      ) : (
        <button type="button" class="close square" popovertarget={id} popovertargetaction="hide" aria-label="閉じる">
          <Icon name="close" />
        </button>
      )}
    </header>
    <div class="modal-body">
      {error !== undefined && (
        <p class="alert" role="alert">
          {error}
        </p>
      )}
      {children}
    </div>
  </dialog>
);

export function scopeQuery(scope: Scope | null): string {
  if (scope === null) return '';
  const { workspace, session } = scope;
  return `?${new URLSearchParams(session === null ? { workspace } : { workspace, session })}`;
}

const VIEWS = {
  chat: 'チャット',
  inbox: '受信箱',
  files: 'ファイル',
  artifacts: 'アーティファクト',
  history: '履歴',
} as const;

/** ワークスペースかセッションの中の、表示の切り替え */
export const Tabs = ({ scope, view }: { scope: Scope; view: keyof typeof VIEWS }) => {
  const chat = `/admin/chat/${scope.workspace}${scope.session === null ? '' : `/${scope.session}`}`;
  const hrefs = {
    chat,
    inbox: `/admin/inbox${scopeQuery(scope)}`,
    files: `/admin/files${scopeQuery(scope)}`,
    history: `/admin/messages${scopeQuery(scope)}`,
    // アーティファクトは、セッションではなくワークスペースのもの
    artifacts: `/admin/artifacts${scopeQuery({ workspace: scope.workspace, session: null })}`,
  };
  return (
    <nav class="tabs" aria-label="表示の切り替え">
      {(['chat', 'inbox', 'files', 'artifacts', 'history'] as const).map((key) => (
        <a href={hrefs[key]} aria-current={current(key === view)}>
          {VIEWS[key]}
        </a>
      ))}
    </nav>
  );
};

/** 全体の一覧を、ワークスペースとセッションで絞り込む */
export const ScopeFilter = ({ nav, path, scope }: { nav: Nav; path: string; scope: Scope | null }) => {
  const workspace = nav.workspaces.find((w) => w.id === scope?.workspace);
  return (
    <div class="scopes">
      <nav aria-label="ワークスペースで絞り込む">
        <a href={path} aria-current={current(scope === null)}>
          すべて
        </a>
        {nav.workspaces.map((w) => (
          <a href={`${path}${scopeQuery({ workspace: w.id, session: null })}`} aria-current={current(workspace === w)}>
            {w.name}
          </a>
        ))}
      </nav>
      {workspace !== undefined && (
        <nav aria-label="セッションで絞り込む">
          <a
            href={`${path}${scopeQuery({ workspace: workspace.id, session: null })}`}
            aria-current={current(scope?.session === null)}
          >
            全セッション
          </a>
          {workspace.sessions.map((s) => (
            <a
              href={`${path}${scopeQuery({ workspace: workspace.id, session: s.id })}`}
              aria-current={current(scope?.session === s.id)}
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

/** 名前を聞かずに、すぐ作る。名前は最初の指示から付く */
export const NewSession = ({ workspace, label, quiet }: { workspace: string; label: string; quiet?: boolean }) => (
  <form method="post" action={`/admin/chat/${workspace}`}>
    <button type="submit" class={quiet ? 'ghost sm add' : 'sm'}>
      <Icon name="plus" />
      {label}
    </button>
  </form>
);

export const Menu = () => (
  <button class="ghost square menu" type="button" popovertarget="side" aria-label="メニュー" title="メニュー">
    <Icon name="panelLeft" />
  </button>
);

export const AppShell = ({
  shell,
  here,
  title,
  refresh,
  script,
  workspaceError,
  aside,
  children,
}: {
  shell: Shell;
  here: Here;
  title: string;
  refresh?: number;
  script?: string;
  workspaceError?: string | undefined;
  /** 右のパネル（広い画面では常に出し、狭い画面では引き出し） */
  aside?: Child;
  children: Child;
}) => (
  <Document nonce={shell.nonce} title={title} refresh={refresh} script={script} side>
    <div class={aside === undefined ? 'app' : 'app has-detail'}>
      <Sidebar nav={shell.nav} here={here} viewer={shell.viewer} />
      <main class="main">{children}</main>
      {aside}
    </div>
    {shell.viewer.admin && (
      <Modal id="new-workspace" title="新しいワークスペース" error={workspaceError} back="/admin/chat">
        <form method="post" action="/admin/chat">
          <label for="workspace-name">名前</label>
          <input id="workspace-name" name="name" placeholder="例: 決済の改修" maxlength={80} required autofocus />
          <p class="muted">開発する対象ごとに 1 つ作ります。</p>
          <div class="modal-actions">
            <button type="button" class="quiet" popovertarget="new-workspace" popovertargetaction="hide">
              やめる
            </button>
            <button type="submit">作成</button>
          </div>
        </form>
      </Modal>
    )}
  </Document>
);

/** 会話でない画面：見出しと、読み幅を持つ本文 */
export const Page = ({
  shell,
  here,
  title,
  refresh,
  script,
  tools,
  fill,
  children,
}: PropsWithChildren<{
  shell: Shell;
  here: Here;
  title: string;
  refresh?: number | undefined;
  script?: string;
  tools?: Child;
  /** 本文を読み幅に収めず、残りの高さいっぱいに使う */
  fill?: boolean;
}>) => (
  <AppShell shell={shell} here={here} title={title} refresh={refresh} script={script}>
    <header class="bar">
      <Menu />
      <h1>{title}</h1>
      {tools}
    </header>
    {fill ? (
      <div class="fill">{children}</div>
    ) : (
      <div class="scroll">
        <div class="page">{children}</div>
      </div>
    )}
  </AppShell>
);
