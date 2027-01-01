// 入力と確認のモーダル
import type { PropsWithChildren } from 'hono/jsx';
import { Icon } from './icons.tsx';
import { Alert } from './view-common.tsx';

/**
 * `popover` なので、スクリプトなしで開閉できる。
 * 送信に失敗して出し直すとき（`error`）や、URL で開くとき（`open`）は、開いた状態で描き、閉じると `back` へ戻る
 */
export const Modal = ({
  id,
  title,
  error,
  open = error !== undefined,
  back,
  children,
}: PropsWithChildren<{ id: string; title: string; error?: string | undefined; open?: boolean; back?: string }>) => (
  <dialog id={id} class="modal" aria-labelledby={`${id}-title`} {...(open ? { open: true } : { popover: 'auto' })}>
    <header>
      <h2 id={`${id}-title`}>{title}</h2>
      {open ? (
        <a class="button close square" href={back} aria-label="閉じる">
          <Icon name="close" />
        </a>
      ) : (
        <button type="button" class="close square" popovertarget={id} popovertargetaction="hide" aria-label="閉じる">
          <Icon name="close" />
        </button>
      )}
    </header>
    <div class="modal-body">
      <Alert text={error} />
      {children}
    </div>
  </dialog>
);

/** `popover` のモーダル（`target`）を、何もせずに閉じる */
export const Cancel = ({ target }: { target: string }) => (
  <button type="button" class="quiet" popovertarget={target} popovertargetaction="hide">
    やめる
  </button>
);
