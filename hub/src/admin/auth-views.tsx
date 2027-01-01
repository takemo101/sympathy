import type { PropsWithChildren } from 'hono/jsx';
import { Document } from './layout.tsx';

const Standalone = ({ nonce, title, children }: PropsWithChildren<{ nonce: string; title: string }>) => (
  <Document nonce={nonce} title={title}>
    <main class="standalone">
      <p class="brand">sympathy</p>
      <h1>{title}</h1>
      {children}
    </main>
  </Document>
);

export const NoticePage = ({
  nonce,
  title,
  back,
  backLabel = '戻る',
  children,
}: PropsWithChildren<{ nonce: string; title: string; back?: string; backLabel?: string }>) => (
  <Standalone nonce={nonce} title={title}>
    <p>{children}</p>
    {back !== undefined && (
      <a class="button quiet" href={back}>
        {backLabel}
      </a>
    )}
  </Standalone>
);

export const LoginPage = ({ nonce, error }: { nonce: string; error: string | null }) => (
  <Standalone nonce={nonce} title="ハブにログイン">
    {error !== null && (
      <p class="alert" role="alert">
        {error}
      </p>
    )}
    <form class="stack" method="post" action="/admin/login">
      <div>
        <label for="token">管理トークン</label>
        <input id="token" name="token" type="password" autocomplete="current-password" required />
      </div>
      <button type="submit">ログイン</button>
    </form>
    <p class="muted">ハブの ADMIN_TOKEN に設定した文字列です。</p>
  </Standalone>
);
