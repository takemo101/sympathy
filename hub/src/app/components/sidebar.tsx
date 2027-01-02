// 左の移動先：ワークスペースとセッション、端末の状態、ほかの画面、配色
import { Folder, History, Inbox, LogOut, MessagesSquare, Monitor, Moon, Plus, Sun, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, NavLink } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { post } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import type { NavData } from '../../api/nav.ts';
import { NAME_MAX } from '../../chat.ts';
import { LINK } from '../../format.ts';
import { chatPath, machinePath } from '../../paths.ts';
import { ActionForm } from './action-form.tsx';
import { Avatar } from './chat/avatar.tsx';
import { Dot, ErrorAlert, Muted } from './common.tsx';
import { Modal } from './modal.tsx';

const item = ({ isActive }: { isActive: boolean }) =>
  cn(
    'flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-foreground/80 transition-colors [overflow-wrap:anywhere] hover:bg-foreground/5 hover:text-foreground',
    isActive && 'bg-accent font-semibold text-foreground hover:bg-accent',
  );

const Heading = ({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) => (
  <div className="mt-5 mb-1 flex h-6 items-center justify-between pr-1 pl-2.5">
    <h2 className="text-xs font-semibold tracking-wide text-muted-foreground">{children}</h2>
    {action}
  </div>
);

/** 名前を聞かずに、すぐ作る。名前は最初の指示から付く */
export function NewSession({ workspace, label, quiet }: { workspace: string; label: string; quiet?: boolean }) {
  const { run, pending, error } = useAction();
  return (
    <>
      <Button
        size="sm"
        variant={quiet ? 'ghost' : 'default'}
        className={cn(quiet && 'w-full justify-start font-normal')}
        disabled={pending}
        onClick={() => run(() => post(`/admin/api/chat/${workspace}`))}
      >
        <Plus />
        {label}
      </Button>
      <ErrorAlert text={error} />
    </>
  );
}

/** ワークスペースを作るモーダル。開くボタンは `trigger` */
export function NewWorkspace({ trigger }: { trigger: React.ReactNode }) {
  return (
    <Modal title="新しいワークスペース" trigger={trigger}>
      {(close) => (
        <ActionForm action="/admin/api/chat" onDone={close} className="grid gap-3">
          <Label htmlFor="workspace-name">名前</Label>
          <Input id="workspace-name" name="name" placeholder="例: 決済の改修" maxLength={NAME_MAX} required autoFocus />
          <Muted>開発する対象ごとに 1 つ作ります。</Muted>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={close}>
              やめる
            </Button>
            <Button type="submit">作成</Button>
          </div>
        </ActionForm>
      )}
    </Modal>
  );
}

/** ブランドの印（favicon と同じ、重なる 2 つの輪） */
const Mark = () => (
  <svg viewBox="0 0 24 24" className="size-5 text-primary" aria-hidden="true">
    <g fill="none" stroke="currentColor" strokeWidth="2.4">
      <circle cx="9" cy="12" r="6" />
      <circle cx="15" cy="12" r="6" opacity="0.55" />
    </g>
  </svg>
);

const THEMES = [
  ['light', 'ライト', Sun],
  ['dark', 'ダーク', Moon],
  ['system', '自動', Monitor],
] as const;

/** このブラウザの配色。選びの保存と適用は theme.ts（`data-theme-set` を押すと変わる） */
function ThemeToggle() {
  const read = () => document.documentElement.dataset.themeChoice ?? 'system';
  const [theme, setTheme] = useState(read);
  useEffect(() => {
    const changed = () => setTheme(read());
    addEventListener('sympathy:theme', changed);
    return () => removeEventListener('sympathy:theme', changed);
  });
  return (
    <fieldset className="flex gap-0.5 rounded-lg bg-foreground/5 p-0.5" aria-label="配色">
      {THEMES.map(([name, label, Icon]) => (
        <button
          key={name}
          type="button"
          data-theme-set={name}
          aria-pressed={theme === name}
          aria-label={label}
          title={`配色：${label}`}
          className="grid size-7 place-items-center rounded-md text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs"
        >
          <Icon className="size-3.5" />
        </button>
      ))}
    </fieldset>
  );
}

export function Sidebar({
  data: { nav, viewer },
  workspace,
  onNavigate,
  onMachine,
}: {
  data: NavData;
  /** 開いているワークスペース */
  workspace: string | undefined;
  onNavigate?: () => void;
  /** 端末を押した。その端末のモーダルを、いまの画面の上に開く */
  onMachine: (name: string) => void;
}) {
  const places = [
    ['/admin/chat', 'チャット', MessagesSquare],
    ['/admin/inbox', '受信箱', Inbox],
    ['/admin/files', 'ファイル', Folder],
    ['/admin/messages', '履歴', History],
    ['/admin', '端末', Monitor],
    ...(viewer.team && viewer.admin ? ([['/admin/people', 'メンバー', Users]] as const) : []),
  ] as const;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: リンクはキーボードでも click になる
    <nav
      className="flex min-h-0 flex-1 flex-col [font-feature-settings:'palt']"
      aria-label="移動"
      onClick={(e) => (e.target as Element).closest('a') && onNavigate?.()}
    >
      <Link to="/admin/chat" className="flex items-center gap-2 px-4.5 pt-4 pb-3 text-base font-bold tracking-tight">
        <Mark />
        sympathy
      </Link>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        <ul className="grid gap-0.5">
          {places.map(([to, label, Icon]) => (
            <li key={to}>
              <NavLink to={to} end={to === '/admin' || to === '/admin/chat'} className={item}>
                <Icon className="size-4 text-muted-foreground" />
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
        <Heading
          action={
            viewer.admin && (
              <NewWorkspace
                trigger={
                  <Button variant="ghost" size="icon-xs" aria-label="新しいワークスペース" title="新しいワークスペース">
                    <Plus />
                  </Button>
                }
              />
            )
          }
        >
          ワークスペース
        </Heading>
        <ul className="grid gap-1">
          {nav.workspaces.map((w) => (
            <li key={w.id}>
              <NavLink to={chatPath(w.id)} end className={(s) => cn(item(s), 'font-semibold text-foreground')}>
                <Avatar seed={w.id} name={w.name} className="size-5 rounded-md text-xs" />
                <span className="min-w-0">{w.name}</span>
              </NavLink>
              <ul className="mt-0.5 grid gap-0.5 pl-7">
                {w.sessions.map((s) => (
                  <li key={s.id}>
                    <NavLink to={chatPath(w.id, s.id)} className={item}>
                      {s.title}
                    </NavLink>
                  </li>
                ))}
                {workspace === w.id && (
                  <li>
                    <NewSession workspace={w.id} label="セッション" quiet />
                  </li>
                )}
              </ul>
            </li>
          ))}
        </ul>
      </div>
      <div className="border-t px-2 pt-1 pb-2">
        <h2 className="px-2.5 pt-2 pb-1 text-xs font-semibold tracking-wide text-muted-foreground">端末の状態</h2>
        <ul className="max-h-40 overflow-y-auto">
          {nav.machines.length === 0 && (
            <li>
              <Link to="/admin/machines" className={item({ isActive: false })}>
                端末を追加する
              </Link>
            </li>
          )}
          {nav.machines.map((m) => (
            <li key={m.name}>
              <Link
                to={machinePath(m.name)}
                className={cn(item({ isActive: false }), 'py-1 text-xs')}
                onClick={(event) => {
                  // 修飾キーや中クリックは、これまで通り新しいタブ
                  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  onMachine(m.name);
                }}
              >
                <Dot tone={m.busy ? 'warn' : LINK[m.link].tone} />
                <span className="min-w-0 flex-1">{m.name}</span>
                <span className="text-muted-foreground">{m.busy ? '処理中' : LINK[m.link].label}</span>
              </Link>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex items-center justify-between gap-2 px-1">
          <ThemeToggle />
          {viewer.team ? (
            // 招待した人も使うハブでは、いま誰で開いているかを出す
            <p className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
              <span className="truncate" title={viewer.email ?? undefined}>
                {viewer.email}
              </span>
              <Button asChild variant="ghost" size="icon-sm">
                <a href="/cdn-cgi/access/logout" aria-label="ログアウト" title="ログアウト">
                  <LogOut />
                </a>
              </Button>
            </p>
          ) : (
            <form method="post" action="/admin/logout">
              <Button type="submit" variant="ghost" size="icon-sm" aria-label="ログアウト" title="ログアウト">
                <LogOut />
              </Button>
            </form>
          )}
        </div>
      </div>
    </nav>
  );
}
