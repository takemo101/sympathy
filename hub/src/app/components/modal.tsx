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
  children,
}: {
  title: string;
  trigger?: ReactNode;
  open?: boolean;
  onClose?: () => void;
  className?: string;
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
      <DialogContent className={className} aria-describedby={undefined}>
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
                return result;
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
