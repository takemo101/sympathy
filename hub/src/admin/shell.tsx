// 画面（src/app/ の 1 ページのアプリ）の HTML と、ログインや知らせの画面が共通で使う外枠

import { raw } from 'hono/html';
import type { PropsWithChildren } from 'hono/jsx';
import { FAVICON } from './favicon.ts';

export const Document = ({ title, app, children }: PropsWithChildren<{ title: string; app?: boolean }>) => (
  <>
    {raw('<!DOCTYPE html>')}
    <html lang="ja">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <title>{title}</title>
        <link rel="icon" href={FAVICON} />
        <link rel="stylesheet" href="/static/app.css" />
        {/* 描く前に配色を当てるので、module にしない */}
        <script src="/static/theme.js" />
        {app && <script type="module" src="/static/main.js" />}
      </head>
      <body>{children}</body>
    </html>
  </>
);

/** どのページの URL にも返す。中身は、ブラウザで URL を読んで作る */
export const AppPage = () => (
  <Document title="sympathy" app>
    <div id="root" />
  </Document>
);
