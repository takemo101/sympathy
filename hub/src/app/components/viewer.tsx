// ファイルと、会話から開くアーティファクトを、画面を移らずに大きなモーダルで見る
import type { ReactNode } from 'react';

export interface Viewed {
  readonly id: string;
  readonly name: string;
}

export interface Viewer {
  openFile(file: Viewed): void;
  openArtifact(artifact: Viewed): void;
}

export function ViewerProvider({ children }: { children: ReactNode }) {
  return children;
}

export function useViewer(): Viewer {
  return { openFile: () => {}, openArtifact: () => {} };
}

/** ファイルへのリンク。見られる種類は、そのまま押すとモーダルで開き、修飾キーや中クリックは新しいタブ */
export function FileLink({ file, className, children }: { file: Viewed; className?: string; children: ReactNode }) {
  return (
    <a className={className} href={`/admin/files/${file.id}`}>
      {children}
    </a>
  );
}
