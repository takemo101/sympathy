// 左の移動先：ワークスペースとセッション、端末の状態、ほかの画面、配色
import { Monitor, Moon, Plus, Sun } from 'lucide-react';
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
import { chatPath } from '../../paths.ts';
import { ActionForm } from './action-form.tsx';
import { Dot, ErrorAlert, Muted } from './common.tsx';
import { Modal } from './modal.tsx';

const item = ({ isActive }: { isActive: boolean }) =>
  cn(
    'flex items-center gap-2 rounded-md px-2 py-1 text-sm [overflow-wrap:anywhere] hover:bg-secondary',
    isActive && 'bg-accent font-semibold',
  );

const Heading = ({ children }: { children: React.ReactNode }) => (
  <h2 className="mx-2 mt-4 mb-1 text-xs font-semibold text-muted-foreground">{children}</h2>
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
    <fieldset className="mb-2 flex w-full gap-0.5 rounded-lg bg-secondary p-0.5" aria-label="配色">
      {THEMES.map(([name, label, Icon]) => (
        <button
          key={name}
          type="button"
          data-theme-set={name}
          aria-pressed={theme === name}
          className="flex flex-1 items-center justify-center gap-1 rounded-md py-1 text-xs text-muted-foreground aria-pressed:bg-background aria-pressed:font-semibold aria-pressed:text-foreground"
        >
          <Icon className="size-3.5" />
          {label}
        </button>
      ))}
    </fieldset>
  );
}

export function Sidebar({
  data: { nav, viewer },
  workspace,
  onNavigate,
}: {
  data: NavData;
  /** 開いているワークスペース */
  workspace: string | undefined;
  onNavigate?: () => void;
}) {
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: リンクはキーボードでも click になる
    <nav
      className="flex min-h-0 flex-1 flex-col"
      aria-label="移動"
      onClick={(e) => (e.target as Element).closest('a') && onNavigate?.()}
    >
      <Link to="/admin/chat" className="px-4 py-3 text-base font-bold tracking-tight">
        sympathy
      </Link>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        <Heading>
          <NavLink to="/admin/chat" end>
            ワークスペース
          </NavLink>
        </Heading>
        <ul>
          {nav.workspaces.map((w) => (
            <li key={w.id}>
              <NavLink to={chatPath(w.id)} end className={(s) => cn(item(s), 'font-semibold')}>
                {w.name}
              </NavLink>
              <ul className="mb-2 ml-3 border-l pl-1">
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
        {viewer.admin && (
          <Modal
            title="新しいワークスペース"
            trigger={
              <Button variant="ghost" size="sm" className="mt-1 w-full justify-start">
                <Plus />
                新しいワークスペース
              </Button>
            }
          >
            {(close) => (
              <ActionForm action="/admin/api/chat" onDone={close} className="grid gap-3">
                <Label htmlFor="workspace-name">名前</Label>
                <Input
                  id="workspace-name"
                  name="name"
                  placeholder="例: 決済の改修"
                  maxLength={NAME_MAX}
                  required
                  autoFocus
                />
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
        )}
        <Heading>端末の状態</Heading>
        <ul>
          {nav.machines.length === 0 && (
            <li>
              <Link to="/admin/machines" className={item({ isActive: false })}>
                端末を追加する
              </Link>
            </li>
          )}
          {nav.machines.map((m) => (
            <li key={m.name}>
              <Link to="/admin" className={item({ isActive: false })}>
                <Dot tone={m.busy ? 'warn' : LINK[m.link].tone} />
                <span className="min-w-0 flex-1">{m.name}</span>
                <small className="text-muted-foreground">{m.busy ? '処理中' : LINK[m.link].label}</small>
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <div className="border-t p-2">
        <ThemeToggle />
        <div className="flex flex-wrap items-center gap-x-1">
          {[
            ['/admin', '端末'],
            ['/admin/inbox', '受信箱'],
            ['/admin/messages', '履歴'],
            ['/admin/files', 'ファイル'],
            ...(viewer.team && viewer.admin ? [['/admin/people', 'メンバー']] : []),
          ].map(([to, label]) => (
            <NavLink key={to} to={to as string} end={to === '/admin'} className={(s) => cn(item(s), 'px-1 text-xs')}>
              {label}
            </NavLink>
          ))}
          {viewer.team ? (
            // 招待した人も使うハブでは、いま誰で開いているかを出す
            <p className="flex w-full items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
              <span className="truncate" title={viewer.email ?? undefined}>
                {viewer.email}
              </span>
              <a href="/cdn-cgi/access/logout" className="underline">
                ログアウト
              </a>
            </p>
          ) : (
            <form method="post" action="/admin/logout" className="ml-auto">
              <Button type="submit" variant="link" size="sm" className="h-auto px-1 text-xs">
                ログアウト
              </Button>
            </form>
          )}
        </div>
      </div>
    </nav>
  );
}
