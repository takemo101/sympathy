import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useNavigate, useRevalidator } from 'react-router';
import type { Done } from '../../api/result.ts';
import { reasonOf } from './api.ts';

/**
 * 操作を 1 つ行う。成功したら、応答の `to` へ移り、表示している値を読み直す。
 * 失敗の理由は `error`。画面は読み直さない
 */
export function useAction() {
  const navigate = useNavigate();
  const { revalidate } = useRevalidator();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (task: () => Promise<Done | undefined>): Promise<boolean> => {
      setPending(true);
      setError(null);
      try {
        const result = await task();
        if (result?.to !== undefined) await navigate(result.to);
        await revalidate();
        return true;
      } catch (e) {
        setError(reasonOf(e));
        return false;
      } finally {
        setPending(false);
      }
    },
    [navigate, revalidate],
  );
  return { run, pending, error, setError };
}

/** 表示している値を、見えている間だけ `ms` ごとに読み直す。null なら止める */
export function useRefresh(ms: number | null): void {
  const { revalidate, state } = useRevalidator();
  useEffect(() => {
    if (ms === null) return;
    const refresh = () => {
      if (!document.hidden && state === 'idle') void revalidate();
    };
    const timer = setTimeout(refresh, ms);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [ms, revalidate, state]);
}

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const media = matchMedia(query);
      media.addEventListener('change', changed);
      return () => media.removeEventListener('change', changed);
    },
    () => matchMedia(query).matches,
  );
}

/** 左右のパネルを常に出す幅（styles.css の `wide:` と同じ） */
export const WIDE = '(min-width: 75rem)';
