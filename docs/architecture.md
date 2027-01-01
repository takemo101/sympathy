# 構成説明

## 全体

```mermaid
graph TD
  B[持ち主のブラウザ] -->|/admin| H[ハブ: Worker + Hono]
  H --> DO[(Durable Object + SQLite)]
  D[常駐 sympathy daemon] <-->|WebSocket| H
  C[CLI] -->|UNIX ソケット| D
  D -->|ACP 標準入出力| A[エージェント]
  A -->|MCP 標準入出力| M[sympathy mcp]
  M -->|UNIX ソケット| D
```

## ファイルの責務

| 場所 | 持つもの |
|---|---|
| `shared/protocol.ts` | フレーム・メッセージの型、上限、境界の検査。依存なし（ハブと常駐の両方が読む） |
| `hub/src/hub.ts` | Durable Object。公開する RPC の口と、下の部品の組み立て（状態と保管は、ここで 1 つずつ作る） |
| `hub/src/hub-*.ts` | 配達の規則：`delivery`（配る・終える・転送）・`sending`（受け付け）・`connections`。画面と端末の操作：`artifacts`・`files`・`shared`・`inbox`・`machines`・`people`・`workspaces`・`screens`。誰に何が見えるかは `visibility` だけが決める |
| `hub/src/store-*.ts`・`chat.ts` ほか | 保管（表のまとまりごと。表の定義は `store-schema.ts`）、ワークスペースと履歴 |
| `hub/src/index.ts`・`*-http.ts`・`access.ts` | Worker の入口、端末の HTTP の口と認証（共通の読み取りは `http-common.ts`） |
| `hub/src/admin/` | 管理画面。`*-routes.tsx` が経路、`*-views.tsx` が画面（チャットは `chat-*`）。表は `data-table.tsx` の部品で出す |
| `hub/src/client/` | ブラウザで動くスクリプト（`hub/build.mjs` で `hub/public/` にまとめる） |
| `daemon/src/daemon.ts` | 常駐の組み立て：設定、ハブとの接続、停止 |
| `daemon/src/daemon-*.ts` | 状態の持ち主ごと：`delivery`（待ちの列・二度実行しない記録）・`turn`（1 回の処理）・`sessions`（エージェントの会話）・`requests`（ハブへの問い合わせと返信待ち）・`ipc`（合言葉と経路）・`attachments`・`artifacts`・`shared`（共有ファイル）・`rotation`（キー） |
| `daemon/src/cli.ts`・`cli-*.ts` | `cli.ts` は振り分けだけ。コマンドは `cli-<分野>.ts`、共通の部品は `cli-args`・`cli-io`・`cli-client`・`cli-usage` |
| `daemon/src/mcp.ts`・`mcp-user.ts` | エージェントと手元の道具。権限が違うので互いに読み込まない（共通は `mcp-server.ts`・`mcp-artifact.ts`） |
| `daemon/src/ipc.ts`・`config.ts`・`store.ts`・`prompt.ts` | UNIX ソケット、設定、会話の ID と記録、エージェントに渡す文 |
| `daemon/src/hub.ts`・`ws.ts` | ハブとの接続（ファイルの HTTP を含む）、最小の WebSocket クライアント |
| `daemon/src/attachments.ts` | 添えるファイル：OS の制限の中での写し取り、受け取りの置き場（`SYMPATHY_HOME/inbox`）と掃除 |
| `daemon/src/acp/` | ACP の接続と会話、起動方法（`profiles`）、pi の RPC の訳し役と拡張（`pi`）、許可の回答（`permission`・`command`）、OS の制限（`sandbox`） |

## 状態の所有

| 状態 | 所有者 |
|---|---|
| 機械・キーのハッシュ・登録プロジェクトの写し・メッセージと状態・ワークスペース・参加者・セッション | Durable Object の SQLite |
| ログインの失敗回数 | Durable Object |
| ハブの URL・機械のキー・CLI の合言葉・プロジェクトのパス | `~/.sympathy/config.json` |
| 会話の ID | `~/.sympathy/state.json` |
| 処理を始めたメッセージの ID（再起動後に二度実行しないため） | `~/.sympathy/started.json` |
| 送受信の記録 | `~/.sympathy/log.jsonl` |
| 待ちの列・処理中・`done-ok` 待ち | 常駐のメモリ（消えたら、ハブの状態から立て直す） |

## 時間と並行

- ハブは 1 つの Durable Object が順に処理する。
- 常駐はプロジェクトごとに 1 件ずつ、プロジェクト間は並行。
- 切断と再起動の扱いは [protocol の配達の規則](protocol.md#配達の規則)。

## 信頼の境界

| 境界 | 扱い |
|---|---|
| ネットワーク → ハブ | 機械のキー、管理画面はログイン。フレームは `shared/protocol.ts` で検査 |
| ハブ → 常駐 | ハブは信頼するが、本文はエージェントに「他者のデータ」として渡す |
| 常駐 → エージェント | OS の制限と許可の回答（[F9](features/safety.md#f9-権限と-os-の制限)） |
| エージェント → 常駐 | ソケットの合言葉。エージェント用は自分のプロジェクトの道具だけ |

## 既知の構造上の負債

- `hub/src/hub.ts` は 500 行の目安を少し超える。中身は RPC の口（部品への受け渡し）と組み立てだけで、Durable Object の口を 1 つのクラスに置く必要がある。
- 配備済みのハブはないので、`messages.session` を足す移行処理はない。配備後に形を変えるときは、移行が要る。
