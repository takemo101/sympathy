// どの画面も使う小さな部品
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { jst, shortTime } from '../../format.ts';

export const Short = ({ at }: { at: number }) => (
  <span className="whitespace-nowrap" title={`${jst(at)} JST`}>
    {shortTime(at)}
  </span>
);

export const Time = ({ at }: { at: number }) => <span className="whitespace-nowrap">{`${jst(at)} JST`}</span>;

export type Tone = 'ok' | 'warn' | 'bad' | 'off';

const TONE: Record<Tone, string> = {
  ok: 'text-success',
  warn: 'text-warning',
  bad: 'text-destructive',
  off: 'text-muted-foreground',
};

export const Dot = ({ tone }: { tone: Tone }) => (
  <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full bg-current', TONE[tone])} />
);

/** 状態の札 */
export const ToneBadge = ({ tone, children }: { tone: Tone; children: ReactNode }) => (
  <span
    className={cn(
      'inline-flex items-center gap-1.5 rounded-full bg-current/10 px-2 py-px text-xs font-medium whitespace-nowrap',
      TONE[tone],
    )}
  >
    {children}
  </span>
);

export const ErrorAlert = ({ text }: { text: string | null | undefined }) =>
  text == null ? null : (
    <p className="mb-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
      {text}
    </p>
  );

export const Muted = ({ className, children }: { className?: string; children: ReactNode }) => (
  <p className={cn('text-sm text-muted-foreground', className)}>{children}</p>
);

/** 見出しと、その節の操作 */
export const Section = ({
  title,
  count,
  tools,
  children,
}: {
  title: string;
  count?: number;
  tools?: ReactNode;
  children: ReactNode;
}) => (
  <section className="mb-9">
    <div className="mb-3 flex min-h-8 flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-bold tracking-tight [font-feature-settings:'palt']">
        {title}
        {count !== undefined && (
          <span className="ml-2 rounded-full bg-secondary px-2 text-xs text-muted-foreground">{count}</span>
        )}
      </h2>
      {tools}
    </div>
    {children}
  </section>
);
