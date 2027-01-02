// ファイルと、会話から開くアーティファクトを、画面を移らずに大きなモーダルで見る
import { createContext, type MouseEvent, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { ArtifactApp } from '@/components/artifact-app';
import { FileBody, fillsViewer } from '@/components/file-body';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { get, reasonOf } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { FileViewData } from '../../api/files.ts';
import { artifactPath, filePath, pdfPath, viewPath } from '../../paths.ts';
import { opensViewer, viewKind } from '../../view-kind.ts';

export interface Viewed {
  readonly id: string;
  readonly name: string;
}

export interface Viewer {
  openFile(file: Viewed): void;
  openArtifact(artifact: Viewed): void;
}

interface Opened extends Viewed {
  readonly app: boolean;
}

const ViewerContext = createContext<Viewer | null>(null);

const NOWHERE: Viewer = { openFile: () => {}, openArtifact: () => {} };

export const useViewer = (): Viewer => useContext(ViewerContext) ?? NOWHERE;

export function ViewerProvider({ children }: { children: ReactNode }) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const viewer = useMemo<Viewer>(
    () => ({
      openFile: ({ id, name }) => setOpened({ id, name, app: false }),
      openArtifact: ({ id, name }) => setOpened({ id, name, app: true }),
    }),
    [],
  );
  // 別の画面へ移ったら閉じる（戻る操作や「ページで開く」）
  const { pathname, search } = useLocation();
  // biome-ignore lint/correctness/useExhaustiveDependencies: 移動のたびに閉じる
  useEffect(() => setOpened(null), [pathname, search]);
  return (
    <ViewerContext value={viewer}>
      {children}
      {/* 閉じたら消す（映像や音声、アプリの読み直しを止める） */}
      {opened !== null && <ViewerModal opened={opened} close={() => setOpened(null)} />}
    </ViewerContext>
  );
}

function ViewerModal({ opened, close }: { opened: Opened; close: () => void }) {
  const { id, name, app } = opened;
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="flex h-[calc(100dvh-2rem)] w-[min(72rem,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none max-sm:h-dvh max-sm:w-screen max-sm:max-w-none max-sm:rounded-none"
        showCloseButton={false}
        aria-describedby={undefined}
        // 外側を押して閉じるのは、ファイルだけ（アプリは、入力が消える）
        onInteractOutside={app ? (event) => event.preventDefault() : undefined}
      >
        <header className="flex items-center gap-2 border-b px-3 py-2">
          <DialogTitle className="mr-auto min-w-0 truncate leading-normal">{name}</DialogTitle>
          {app ? (
            // 版の切り替え・外部通信の許可・削除は、アーティファクトのページにある
            <Button asChild variant="ghost" size="sm">
              <Link to={artifactPath(id)}>ページで開く</Link>
            </Button>
          ) : (
            <>
              <Button asChild variant="ghost" size="sm">
                <a href={filePath(id)} download={name}>
                  ダウンロード
                </a>
              </Button>
              {/* 枠の中の PDF は、1 ページ目しか出ないブラウザがある（iPhone の Safari） */}
              {viewKind(name)?.kind === 'pdf' && (
                <Button asChild variant="ghost" size="sm">
                  <a href={pdfPath(id)} target="_blank" rel="noopener">
                    新しいタブで開く
                  </a>
                </Button>
              )}
            </>
          )}
          <Button variant="ghost" size="icon-sm" aria-label="閉じる" onClick={close}>
            ×
          </Button>
        </header>
        {app ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <ArtifactApp id={id} />
          </div>
        ) : (
          <LoadedFile key={id} id={id} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function LoadedFile({ id }: { id: string }) {
  const [data, setData] = useState<FileViewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    get<FileViewData>(`/admin/api/files/${encodeURIComponent(id)}/view`).then(
      (loaded) => current && setData(loaded),
      (e: unknown) => current && setError(reasonOf(e)),
    );
    return () => {
      current = false;
    };
  }, [id]);
  const fill = data !== null && fillsViewer(data.content);
  return (
    <div className={cn('min-h-0 flex-1', fill ? 'flex flex-col' : 'overflow-y-auto px-6 py-4')}>
      {error !== null && (
        <p className="p-4 text-destructive" role="alert">
          {error}
        </p>
      )}
      {data !== null && <FileBody file={data} />}
    </div>
  );
}

/** ファイルへのリンク。見られる種類は、そのまま押すとモーダルで開き、修飾キーや中クリックは新しいタブ。ほかは保存 */
export function FileLink({
  file,
  className,
  children,
}: {
  /** `size` を渡すと、大きすぎて見られないファイルも、そのまま保存になる */
  file: Viewed & { readonly size?: number };
  className?: string;
  children: ReactNode;
}) {
  const viewer = useContext(ViewerContext);
  const { id, name, size } = file;
  const viewable = size === undefined ? viewKind(name) !== null : opensViewer({ name, size });
  if (!viewable) {
    return (
      <a className={className} href={filePath(id)} download={name}>
        {children}
      </a>
    );
  }
  const open = (event: MouseEvent) => {
    if (viewer === null || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    viewer.openFile({ id, name });
  };
  return (
    <a className={className} href={viewPath(id)} target="_blank" rel="noopener" onClick={open}>
      {children}
    </a>
  );
}
