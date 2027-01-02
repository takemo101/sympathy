// ファイルの名前や札のリンク。見られるものは、画面を移らずにモーダルで開き（client/viewer-modal.ts）、
// ほかは保存する。修飾キーを押した場合や、スクリプトがない場合は、新しいタブで開く
import type { PropsWithChildren } from 'hono/jsx';
import { opensViewer } from '../view-kind.ts';
import { filePath, viewPath } from '../paths.ts';

/** ビューアを開くリンク。`data-view` は、本文からは作れない（無害化で `data-*` は落ちる） */
export const ViewLink = ({
  id,
  name,
  class: className,
  children,
}: PropsWithChildren<{ id: string; name: string; class?: string | undefined }>) => (
  <a class={className} href={viewPath(id)} target="_blank" rel="noopener" data-view={name}>
    {children}
  </a>
);

export const FileLink = ({
  id,
  name,
  size,
  class: className,
  children,
}: PropsWithChildren<{ id: string; name: string; size: number; class?: string }>) =>
  opensViewer({ name, size }) ? (
    <ViewLink id={id} name={name} class={className}>
      {children}
    </ViewLink>
  ) : (
    <a class={className} href={filePath(id)} download={name}>
      {children}
    </a>
  );
