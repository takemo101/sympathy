# ADR-0009 常駐の WebSocket は自前で持つ

- 日付：2026-12-29

## 決めたこと

`daemon/src/ws.ts` に、`node:net`・`node:tls` の上の最小の WebSocket クライアントを持つ。組み込みの `WebSocket` は使わない。

## 理由

scriptc 0.6.0 の `WebSocket` は upgrade の要求に `Transfer-Encoding: chunked` を付け、workerd がフレームを誤読して切る（このヘッダーを除くと正常）。偽のハブ（`ws`）は受け付けるので、実物をつなぐまで分からなかった。`node:tls` は、信頼できない証明書と名前の不一致を拒否することを確かめた。

## 採らなかった案

- `bun build --compile` に切り替える：組み込みの WebSocket が使えるが、利用者の選んだ scriptc をやめ、バイナリが大きくなる。scriptc で同様の問題が続くなら戻る。

## 残る限界

接続の実装を自分で保守する。拡張（圧縮）は扱わない。
