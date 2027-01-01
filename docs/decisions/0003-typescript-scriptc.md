# ADR-0003 TypeScript で書き、scriptc でバイナリにする

- 日付：2026-12-29

## 決めたこと

ハブ・常駐・CLI を TypeScript にする。常駐と CLI は scriptc で 1 つのバイナリにする。ソースは Node.js 24 でもそのまま動く書き方を保ち、`pnpm run build` を検査に含める。

## 理由

ハブと型と検査を共有でき、rikai の実装を移せる。試作（2026-12-29）で、ソケット・子プロセス・`agy acp` の初期化・WebSocket・HTTPS が動き、約 2MB・常駐約 14MB だった。

## 採らなかった案

- Rust：公式 ACP SDK はあるが、型が 2 言語に分かれ、rikai を書き直すことになる。
- `bun build --compile`：同じ試作で 61MB。scriptc で詰まったときの代わりにする。

## 残る限界

scriptc は実験段階で、Node と違う動きがある（`WebSocket` の `headers` は無視された）。Claude と Codex のアダプターには Node.js が要る。
