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

/** モーダルの閉じ方。`popover` のものは `target`、URL で開いたものは戻り先の `href` */
export type CancelTo = { readonly target: string } | { readonly href: string };

/** モーダルを、何もせずに閉じる */
export const Cancel = (to: CancelTo) =>
  'href' in to ? (
    <a class="button quiet" href={to.href}>
      やめる
    </a>
  ) : (
    <button type="button" class="quiet" popovertarget={to.target} popovertargetaction="hide">
      やめる
    </button>
  );

/** 元に戻せない操作の確認：やめるか、`action` に送る。子は、一緒に送る隠した値 */
export const ConfirmForm = ({
  action,
  cancel,
  label,
  children,
}: PropsWithChildren<{ action: string; cancel: CancelTo; label: string }>) => (
  <form class="modal-actions" method="post" action={action}>
    {children}
    <Cancel {...cancel} />
    <button type="submit" class="danger">
      {label}
    </button>
  </form>
);
