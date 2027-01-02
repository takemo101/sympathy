// ファイルと、会話から開くアーティファクトを、画面を移らずに大きなモーダルで見る
import type { ReactNode } from 'react';

export function ViewerProvider({ children }: { children: ReactNode }) {
  return children;
}
