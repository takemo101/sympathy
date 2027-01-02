// ファイルの名前や札のリンク。ビューアで見られるものは新しいタブで開き、ほかは保存する
import type { PropsWithChildren } from 'hono/jsx';
import { opensViewer } from '../view-kind.ts';
import { filePath, viewPath } from './paths.ts';

export const FileLink = ({
  id,
  name,
  size,
  class: className,
  children,
}: PropsWithChildren<{ id: string; name: string; size: number; class?: string }>) =>
  opensViewer({ name, size }) ? (
    <a class={className} href={viewPath(id)} target="_blank" rel="noopener">
      {children}
    </a>
  ) : (
    <a class={className} href={filePath(id)} download={name}>
      {children}
    </a>
  );
