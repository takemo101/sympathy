// 会話の本体（発言と処理中の行）：末尾への追従と「最新へ」
import { ArrowDown } from 'lucide-react';
import {
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/ui/button';
import type { ShownMessage } from '../../../hub-types.ts';
import { grouped } from './grouping.ts';

export function ChatLog({
  messages,
  ref,
  children,
}: {
  messages: readonly ShownMessage[];
  /** 本体の要素（まとめて畳むのに使う） */
  ref?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  /** 図や枠は後から高さが決まるので、末尾を見ている間は付いていく */
  const following = useRef(true);
  const seen = useRef<Set<string> | null>(null);
  /** 上を読んでいる間に出す「最新へ」。その間に届いた発言の数も出す */
  const [jump, setJump] = useState({ away: false, unseen: 0 });
  useImperativeHandle(ref, () => box.current as HTMLDivElement, []);

  const follow = useCallback(() => {
    const live = box.current;
    if (live !== null && following.current) live.scrollTop = live.scrollHeight;
  }, []);
  const show = useCallback((added: number) => {
    const live = box.current;
    if (live === null) return;
    const away = live.scrollHeight - live.scrollTop - live.clientHeight > 200;
    setJump((last) => ({ away, unseen: away ? last.unseen + added : 0 }));
  }, []);

  useLayoutEffect(() => {
    const ids = grouped(messages).map(([first]) => first.id);
    const known = seen.current;
    const added = known === null || following.current ? 0 : ids.filter((id) => !known.has(id)).length;
    seen.current = new Set(ids);
    follow();
    show(added);
  }, [messages, follow, show]);

  useEffect(() => {
    const grown = new ResizeObserver(follow);
    grown.observe(content.current as HTMLDivElement);
    return () => grown.disconnect();
  }, [follow]);

  const toEnd = () => {
    const live = box.current;
    if (live === null) return;
    following.current = true;
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    live.scrollTo({ top: live.scrollHeight, behavior });
  };

  return (
    <>
      <div
        ref={box}
        className="min-h-0 flex-1 overflow-y-auto bg-muted/40"
        data-testid="chat-log"
        onScroll={(event) => {
          const live = event.currentTarget;
          following.current = live.scrollHeight - live.scrollTop - live.clientHeight < 60;
          show(0);
        }}
      >
        <div ref={content}>{children}</div>
      </div>
      {/* 会話の下端に浮かせる。場所を取らない */}
      <div className="relative z-10 h-0">
        {jump.away && (
          <Button
            variant="outline"
            size="sm"
            className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-background shadow-lg"
            onClick={toEnd}
          >
            <ArrowDown />
            <span aria-live="polite">{jump.unseen > 0 ? `新しい発言 ${jump.unseen} 件` : '最新へ'}</span>
          </Button>
        )}
      </div>
    </>
  );
}
