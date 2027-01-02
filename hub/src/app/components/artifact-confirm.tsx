// アプリが頼む操作の確認の画面。ブラウザの最前面（`showModal`）に出すので、画面全体を覆い、開いているモーダルの上になる。
// アプリは自分の枠の外に描けないので、本物と区別できる（ADR-0037）
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { reasonOf } from '@/lib/api';
import { ARM_MS, type Asking } from '@/lib/artifact/confirm';
import { ErrorAlert } from './common.tsx';

export function ConfirmDialog({ asking: { ask, finish } }: { asking: Asking }) {
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  // 押した瞬間に確かめるので、値は ref で持ち、見た目だけを state で描き直す
  const armed = useRef(false);
  const read = useRef(true);
  const running = useRef(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const mark = useRef(() => setReady(armed.current && read.current && !running.current));

  const cancel = useRef(() => {});
  useEffect(() => {
    cancel.current = () => {
      // 送っている途中で閉じても、結果が出るまで次の確認を出さない
      if (running.current) dialog.current?.close();
      else finish(false);
    };
  }, [finish]);

  useLayoutEffect(() => {
    const element = dialog.current;
    if (element === null) return;
    element.showModal();
    const text = element.querySelector<HTMLElement>('[data-read]');
    const seen = (): boolean => text === null || text.scrollTop + text.clientHeight >= text.scrollHeight - 4;
    const scrolled = (): void => {
      if (seen()) read.current = true;
      mark.current();
    };
    if (text !== null) text.scrollTop = 0;
    read.current = seen();
    text?.addEventListener('scroll', scrolled);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (): void => {
      armed.current = false;
      mark.current();
      clearTimeout(timer);
      timer = setTimeout(() => {
        armed.current = true;
        mark.current();
      }, ARM_MS);
    };
    // 押せるようになる前の操作は、数え直す
    const disarmed = (): void => {
      if (!armed.current) arm();
    };
    // Esc はこの確認だけを閉じる：下にあるモーダルの受け口より先に受ける
    const onEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || !element.open) return;
      event.stopPropagation();
      if (event.isComposing) return;
      event.preventDefault();
      cancel.current();
    };
    document.addEventListener('pointerdown', disarmed, true);
    document.addEventListener('keydown', disarmed, true);
    window.addEventListener('keydown', onEscape, true);
    arm();
    return () => {
      clearTimeout(timer);
      text?.removeEventListener('scroll', scrolled);
      document.removeEventListener('pointerdown', disarmed, true);
      document.removeEventListener('keydown', disarmed, true);
      window.removeEventListener('keydown', onEscape, true);
      element.close();
    };
  }, []);

  const press = async (detail: number) => {
    const element = dialog.current;
    // 連打の 2 回目以降は、確かめた操作ではない
    if (element === null || !armed.current || !read.current || running.current || detail > 1) return;
    running.current = true;
    mark.current();
    let confirmed = false;
    try {
      await ask.run(element);
      confirmed = true;
    } catch (e) {
      setFailed(reasonOf(e));
    }
    running.current = false;
    // 閉じられていれば、ここで終える。開いていれば、成功なら閉じ、失敗なら直せるように残す
    if (!element.open || confirmed) finish(confirmed);
    else mark.current();
  };

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: 背景を押すと取り消す。キーの操作は Esc
    <dialog
      ref={dialog}
      aria-labelledby={title}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(32rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border bg-popover p-0 text-popover-foreground shadow-lg backdrop:bg-black/50"
      onCancel={(event) => {
        event.preventDefault();
        cancel.current();
      }}
      // ブラウザが閉じた（作り直しで閉じた分は、開き直している）
      onClose={(event) => {
        if (!event.currentTarget.open) cancel.current();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) cancel.current();
      }}
    >
      <div className="flex flex-col gap-3 p-4 text-sm">
        <h2 id={title} className="text-base font-semibold">
          {ask.title}
        </h2>
        {ask.body}
        <ErrorAlert text={failed} />
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => cancel.current()}>
            やめる
          </Button>
          {/* 無効にせず印だけにする：押し続けている間の押下も受け取って、数え直す */}
          <Button className="aria-disabled:opacity-50" aria-disabled={!ready} onClick={(e) => void press(e.detail)}>
            {ask.label}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
