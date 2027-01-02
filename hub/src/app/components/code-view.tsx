// 行番号と色分けつきのコード（ファイルを見る画面と、本文のコード。見た目は markdown.css）
import { useLayoutEffect, useRef } from 'react';
import { codeView } from './chat/code.ts';

export function CodeView({ source, language, className }: { source: string; language?: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    box.current?.replaceChildren(codeView(source, language));
  }, [source, language]);
  return <div ref={box} className={className} />;
}
