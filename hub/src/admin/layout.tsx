// どの画面も使う外枠：左の常設のサイドバー（狭い画面では引き出し）と本文
import { raw } from 'hono/html';
import type { Child, PropsWithChildren } from 'hono/jsx';
import { NAME_MAX } from '../chat.ts';
import { LINK } from '../format.ts';
import type { MachineState, Nav } from '../hub-types.ts';
import { FAVICON } from './favicon.ts';
import { Icon } from './icons.tsx';
import { Cancel, Modal } from './modal.tsx';
import { chatPath } from '../paths.ts';
import { STYLE } from './style.ts';
import { ariaCurrent } from './view-common.tsx';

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
        <link rel="icon" href={FAVICON} />
        <style nonce={nonce}>{raw(STYLE)}</style>
        {/* 描く前に配色と幅を当てるので、module にしない */}
        <script src="/static/theme.js" />
        {side && <script src="/static/side.js" />}
        {/* 画面を整え終わるまで描かない（`blocking="render"`）。読み直すたびに、整える前の画面がちらつく */}
        <script type="module" blocking="render" src="/static/viewer-modal.js" />
        <script type="module" blocking="render" src="/static/keep-scroll.js" />
        {script !== undefined && <script type="module" blocking="render" src={`/static/${script}.js`} />}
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
        <a href="/admin/chat" aria-current={ariaCurrent(here.section === 'chat' && here.workspace === undefined)}>
          ワークスペース
        </a>
      </h2>
      <ul class="tree">
        {nav.workspaces.map((w) => (
          <li>
            <a
              class="workspace"
              href={chatPath(w.id)}
              aria-current={ariaCurrent(here.workspace === w.id && here.session === undefined)}
            >
              {w.name}
            </a>
            <ul>
              {w.sessions.map((s) => (
                <li>
                  <a href={chatPath(w.id, s.id)} aria-current={ariaCurrent(here.session === s.id)}>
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
      <a href="/admin" aria-current={ariaCurrent(here.section === 'machines')}>
        端末
      </a>
      <a href="/admin/inbox" aria-current={ariaCurrent(here.section === 'inbox')}>
        受信箱
      </a>
      <a href="/admin/messages" aria-current={ariaCurrent(here.section === 'history')}>
        履歴
      </a>
      <a href="/admin/files" aria-current={ariaCurrent(here.section === 'files')}>
        ファイル
      </a>
      {viewer.team && viewer.admin && (
        <a href="/admin/people" aria-current={ariaCurrent(here.section === 'people')}>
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

/** 名前を聞かずに、すぐ作る。名前は最初の指示から付く */
export const NewSession = ({ workspace, label, quiet }: { workspace: string; label: string; quiet?: boolean }) => (
  <form method="post" action={chatPath(workspace)}>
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
          <input id="workspace-name" name="name" placeholder="例: 決済の改修" maxlength={NAME_MAX} required autofocus />
          <p class="muted">開発する対象ごとに 1 つ作ります。</p>
          <div class="modal-actions">
            <Cancel target="new-workspace" />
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
  script?: string | undefined;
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
