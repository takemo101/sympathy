# ADR-0008 管理画面はサーバー描画で、管理トークンのログイン

> 「クライアントの JavaScript を置かない」は、チャット画面について [ADR-0011](0011-chat-screen.md) で改めた。

- 日付：2026-12-29

## 決めたこと

Hono の JSX で HTML を描き、クライアントの JavaScript を置かない。ログインは Workers の秘密 `ADMIN_TOKEN` と署名つき Cookie。機械の追加と失効は管理画面だけで行う。

## 理由

持ち主 1 人なら外部の認証基盤が要らず、手元の `wrangler dev` でも同じに動く。JavaScript がなければ CSP を厳しくでき、ビルドも増えない。

## 採らなかった案

- Cloudflare Access・GitHub の OAuth：設定と外部への依存が増える。必要になれば前段に足せる。
- React などの SPA：この画面の操作はフォームで足りる。
- CLI から機械を追加する管理 API：同じ操作の入口が 2 つになる。
