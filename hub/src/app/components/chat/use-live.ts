// 会話の読み直し：処理中は 2.5 秒、それ以外は 5 秒ごと。画面が隠れている間は止める。
// 取り込むのは値だけで、開いた状態や打ちかけの入力は、画面がそのまま持つ
import { useEffect, useRef, useState } from 'react';
import { get } from '@/lib/api';
import type { ChatLiveView, ChatView } from '../../../hub-types.ts';
import { apiPath } from './api-path.ts';

const BUSY = 2500;
const IDLE = 5000;

/**
 * 読み直した値。`view`（移動と操作の後に読んだ値）が新しくなったら、その値が出るまで null。
 * 通信が切れていても、次の回で取り直す
 */
export function useLive(path: string, view: ChatView): ChatLiveView | null {
  const [live, setLive] = useState<{ view: ChatView; data: ChatLiveView } | null>(null);
  // 要求の間に読み直された値を、古い応答で上書きしない
  const latest = useRef(view);
  latest.current = view;
  const current = live?.view === view ? live.data : null;
  /** 処理中のものがある。次の読み直しまでの間を決める */
  const pace = useRef(false);
  pace.current = ((current?.thread ?? view.current?.thread)?.pending.length ?? 0) > 0;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let polling = false;
    let stopped = false;
    const poll = async () => {
      clearTimeout(timer);
      if (stopped || document.hidden || polling) return;
      polling = true;
      const base = latest.current;
      try {
        const data = await get<ChatLiveView>(`${apiPath(path)}/live`);
        if (!stopped) {
          pace.current = data.thread.pending.length > 0;
          setLive({ view: base, data });
        }
      } catch {
        // 次の回で取り直す
      }
      polling = false;
      if (!stopped) timer = setTimeout(poll, pace.current ? BUSY : IDLE);
    };
    document.addEventListener('visibilitychange', poll);
    timer = setTimeout(poll, pace.current ? BUSY : IDLE);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [path]);
  return current;
}
