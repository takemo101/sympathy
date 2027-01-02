// モーダルと、元に戻せない操作の確認
import { type ReactNode, useState } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { post } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import type { Done } from '../../api/result.ts';
import { ErrorAlert } from './common.tsx';

/**
 * 開閉を自分で持つなら `trigger`（開くボタン）を、URL や親が持つなら `open` と `onClose` を渡す。
 * `children` が関数なら、閉じる関数を受け取る
 */
export function Modal({
  title,
  trigger,
  open,
  onClose,
  className,
  sticky = false,
  children,
}: {
  title: string;
  trigger?: ReactNode;
  open?: boolean;
  onClose?: () => void;
  className?: string;
  /** 外を押したり Esc では閉じない（閉じるボタンだけ） */
  sticky?: boolean;
  children: ReactNode | ((close: () => void) => ReactNode);
}) {
  const [own, setOwn] = useState(false);
  const shown = open ?? own;
  const change = (next: boolean) => {
    setOwn(next);
    if (!next) onClose?.();
  };
  return (
    <Dialog open={shown} onOpenChange={change}>
      {trigger !== undefined && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent
        className={className}
        aria-describedby={undefined}
        onInteractOutside={(event) => sticky && event.preventDefault()}
        onEscapeKeyDown={(event) => sticky && event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {shown && (typeof children === 'function' ? children(() => change(false)) : children)}
      </DialogContent>
    </Dialog>
  );
}

/** 元に戻せない操作の確認。押すと `action` に送る */
export function Confirm({
  trigger,
  title,
  action,
  body,
  label,
  open,
  onClose,
  onDone,
  stay = false,
  children,
}: {
  trigger?: ReactNode;
  title: string;
  action: string;
  /** 一緒に送る値 */
  body?: Record<string, string>;
  label: string;
  open?: boolean;
  onClose?: () => void;
  /** 送れたときの応答。閉じる（`onClose`）より先に呼ぶ */
  onDone?: (result: Done) => void;
  /** 応答の移り先へ移らない（開いている画面のまま） */
  stay?: boolean;
  children: ReactNode;
}) {
  const [own, setOwn] = useState(false);
  const { run, pending, error, setError } = useAction();
  const change = (next: boolean) => {
    setOwn(next);
    setError(null);
    if (!next) onClose?.();
  };
  return (
    <AlertDialog open={open ?? own} onOpenChange={change}>
      {trigger !== undefined && <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>}
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div>{children}</div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ErrorAlert text={error} />
        <AlertDialogFooter>
          <AlertDialogCancel>やめる</AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={pending}
            onClick={async () => {
              const send = async () => {
                const result = await post(action, body);
                onDone?.(result);
                return stay ? undefined : result;
              };
              if (await run(send)) change(false);
            }}
          >
            {label}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
