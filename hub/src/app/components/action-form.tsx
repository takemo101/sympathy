import type { ComponentProps, FormEvent } from 'react';
import { post } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { ErrorAlert } from './common.tsx';

/** 送ると `action`（`/admin/api/…`）へ送るフォーム。画面は読み直さない。失敗の理由は、上に出す */
export function ActionForm({
  action,
  onDone,
  children,
  ...props
}: Omit<ComponentProps<'form'>, 'action' | 'onSubmit'> & { action: string; onDone?: () => void }) {
  const { run, pending, error } = useAction();
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    if (await run(() => post(action, data))) onDone?.();
  };
  return (
    <form {...props} onSubmit={submit}>
      <ErrorAlert text={error} />
      <fieldset className="contents" disabled={pending}>
        {children}
      </fieldset>
    </form>
  );
}
