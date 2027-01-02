// どの画面も使う外枠：左の移動先（狭い画面では引き出し）と本文
import { PanelLeft, PanelRight } from 'lucide-react';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { Outlet, useLoaderData, useParams, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { useMediaQuery, WIDE } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import type { NavData } from '../../api/nav.ts';
import { MachineDialog } from './machine.tsx';
import { ResizeHandle, usePanelWidth } from './resize-handle.tsx';
import { Sidebar } from './sidebar.tsx';
import { ViewerProvider } from './viewer.tsx';

interface Layout {
  readonly data: NavData;
  readonly openMenu: () => void;
}

const LayoutContext = createContext<Layout | null>(null);

export function useNav(): NavData {
  const layout = useContext(LayoutContext);
  if (layout === null) throw new Error('外枠の外では使えません');
  return layout.data;
}

export function AppLayout() {
  const data = useLoaderData() as NavData;
  // 会話の画面は経路に、一覧などは `?workspace=` にある
  const [search] = useSearchParams();
  const workspace = useParams().workspace ?? search.get('workspace') ?? undefined;
  const wide = useMediaQuery(WIDE);
  const [menu, setMenu] = useState(false);
  /** モーダルで開いている端末 */
  const [machine, setMachine] = useState<string | null>(null);
  const panel = usePanelWidth('sympathy:side', '16rem');
  return (
    <LayoutContext value={{ data, openMenu: () => setMenu(true) }}>
      <ViewerProvider>
        <div className="flex h-dvh min-h-0">
          {wide ? (
            <div className="relative flex shrink-0 flex-col border-r bg-sidebar" style={panel.style}>
              <Sidebar data={data} workspace={workspace} onMachine={setMachine} />
              <ResizeHandle side="left" label="メニュー" set={panel.set} now={panel.width} />
            </div>
          ) : (
            <Sheet open={menu} onOpenChange={setMenu}>
              <SheetContent side="left" className="flex flex-col gap-0 bg-sidebar p-0">
                <SheetTitle className="sr-only">移動</SheetTitle>
                <SheetDescription className="sr-only">移動先の一覧</SheetDescription>
                <Sidebar data={data} workspace={workspace} onNavigate={() => setMenu(false)} onMachine={setMachine} />
              </SheetContent>
            </Sheet>
          )}
          <Outlet />
        </div>
        {machine !== null && <MachineDialog name={machine} onClose={() => setMachine(null)} />}
      </ViewerProvider>
    </LayoutContext>
  );
}

/**
 * 1 つの画面：見出しの行と本文。`aside` は右のパネル（広い画面では常に出し、狭い画面では引き出し）。
 * `fill` は、本文を読み幅に収めず、残りの高さいっぱいに使う
 */
export function Page({
  title,
  heading,
  tools,
  aside,
  dot,
  panelLabel = 'パネル',
  fill,
  children,
}: {
  /** ブラウザの題名と、見出し */
  title: string;
  /** 見出しを文以外にする */
  heading?: ReactNode;
  tools?: ReactNode;
  aside?: ReactNode;
  /** 狭い画面の、右のパネルを開くボタンに点を付ける */
  dot?: boolean;
  /** 右のパネルと、開くボタンの名前 */
  panelLabel?: string;
  fill?: boolean;
  children: ReactNode;
}) {
  const layout = useContext(LayoutContext);
  const wide = useMediaQuery(WIDE);
  const [detail, setDetail] = useState(false);
  const panel = usePanelWidth('sympathy:detail', '20rem');
  useEffect(() => {
    document.title = `${title} - sympathy`;
  }, [title]);
  return (
    <>
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-15 flex-wrap items-center gap-2 border-b bg-background px-3 py-2 md:px-5">
          {!wide && (
            <Button variant="ghost" size="icon" aria-label="メニュー" title="メニュー" onClick={layout?.openMenu}>
              <PanelLeft />
            </Button>
          )}
          {heading ?? (
            <h1 className="min-w-0 text-lg font-bold tracking-tight [font-feature-settings:'palt'] [overflow-wrap:anywhere]">
              {title}
            </h1>
          )}
          {tools}
          {aside !== undefined && !wide && (
            <Button
              variant="ghost"
              size="icon"
              className="relative ml-auto"
              aria-label={panelLabel}
              title={panelLabel}
              onClick={() => setDetail((open) => !open)}
            >
              <PanelRight />
              {dot && <span className="absolute top-1 right-1 size-2 rounded-full bg-warning" />}
            </Button>
          )}
        </header>
        {fill ? (
          <div className="flex min-h-0 flex-1 flex-col">{children}</div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-5xl px-3 py-4 md:px-8 md:py-7">{children}</div>
          </div>
        )}
      </main>
      {aside !== undefined &&
        (wide ? (
          <aside
            className="relative flex shrink-0 flex-col border-l bg-sidebar"
            style={panel.style}
            aria-label={panelLabel}
          >
            <ResizeHandle side="right" label="パネル" set={panel.set} now={panel.width} />
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 text-sm">{aside}</div>
          </aside>
        ) : (
          // 画面を操作したまま見られるように、外を押しても閉じない
          <Sheet open={detail} onOpenChange={setDetail} modal={false}>
            <SheetContent
              side="right"
              className={cn('flex flex-col gap-0 overflow-y-auto bg-sidebar px-4 pb-6 text-sm')}
              onInteractOutside={(event) => event.preventDefault()}
            >
              <SheetTitle className="sr-only">パネル</SheetTitle>
              <SheetDescription className="sr-only">この画面の詳細</SheetDescription>
              {aside}
            </SheetContent>
          </Sheet>
        ))}
    </>
  );
}
