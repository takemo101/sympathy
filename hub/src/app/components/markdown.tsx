// 本文の整形（Markdown・コード・図・HTML の枠）。本文は非信頼なので、無害化した DOM だけを入れる
import { type MouseEvent, memo, useLayoutEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { cn } from '@/lib/utils';
import { renderMarkdown } from './chat/render.ts';

export const Markdown = memo(function Markdown({
  text,
  messageId,
  className,
}: {
  text: string;
  messageId?: string;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  // 本文が変わったときだけ描き直す（読み直しで、描いた図と枠を作り直さない）
  useLayoutEffect(() => {
    box.current?.replaceChildren(renderMarkdown(text, messageId ?? null));
  }, [text, messageId]);
  // 描いた後で足した「保存」のリンクは、画面を読み直さずに移る
  const click = (event: MouseEvent) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[data-navigate]');
    if (link === null || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void navigate(`${link.pathname}${link.search}`);
  };
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: 中のリンクは、キーボードでも click になる
    // biome-ignore lint/a11y/noStaticElementInteractions: 中のリンクの移動を受けるだけ
    <div ref={box} className={cn('md', className)} onClick={click} />
  );
});
