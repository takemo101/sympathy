// ログインと、入れないときの知らせ。画面のアプリ（src/app/）の前に出すので、サーバーで作る
import type { PropsWithChildren } from 'hono/jsx';
import { Document } from './shell.tsx';

const BUTTON =
  'inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90';

const Standalone = ({ title, children }: PropsWithChildren<{ title: string }>) => (
  <Document title={`${title} - sympathy`}>
    <main class="mx-auto flex max-w-sm flex-col gap-4 px-4 pt-[12vh]">
      <p class="text-sm font-bold text-muted-foreground">sympathy</p>
      <h1 class="text-xl font-semibold">{title}</h1>
      {children}
    </main>
  </Document>
);

export const NoticePage = ({
  title,
  back,
  backLabel = '戻る',
  children,
}: PropsWithChildren<{ title: string; back?: string | undefined; backLabel?: string }>) => (
  <Standalone title={title}>
    <p>{children}</p>
    {back !== undefined && (
      <a class="self-start rounded-md border px-4 py-2 text-sm font-medium hover:bg-accent" href={back}>
        {backLabel}
      </a>
    )}
  </Standalone>
);

export const LoginPage = ({ error }: { error: string | null }) => (
  <Standalone title="ハブにログイン">
    {error !== null && (
      <p class="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
        {error}
      </p>
    )}
    <form class="grid gap-3" method="post" action="/admin/login">
      <div class="grid gap-1.5">
        <label class="text-sm font-medium" for="token">
          管理トークン
        </label>
        <input
          class="h-9 rounded-md border bg-background px-3 text-base md:text-sm"
          id="token"
          name="token"
          type="password"
          autocomplete="current-password"
          required
        />
      </div>
      <button class={BUTTON} type="submit">
        ログイン
      </button>
    </form>
    <p class="text-sm text-muted-foreground">ハブの ADMIN_TOKEN に設定した文字列です。</p>
  </Standalone>
);
