# ADR-0002 独自のハブを Workers と 1 つの Durable Object で作る

- 日付：2026-12-29

## 決めたこと

ハブは Cloudflare Workers（Hono）と、SQLite を持つ Durable Object 1 つ。常駐とは WebSocket（休止を使う）で話す。D1 は使わない。

## 理由

- 持ち主 1 人の量なら 1 つの DO で足り、宛先・上限・配達の判定が 1 か所で順に処理される。
- WebSocket の休止で、待機中の時間の課金がない。

## 採らなかった案

- Kampung をそのまま、または互換サーバー：利点は hook を持つクライアントの再利用で、ADR-0001 で要らなくなった。
- 常時起動の VM：無料枠の回収や費用があり、運用が増える。
