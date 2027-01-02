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
| `shared/protocol.ts` | フレーム・メッセージの型と上限、名前と宛先の判定。依存なし（ハブと常駐の両方が読む） |
| `shared/frames.ts`・`json.ts` | フレームの境界の検査、JSON を読むときの最小の判定 |
| `shared/limit-text.ts` | 上限の表示と、超えたときの文（ハブと常駐の両方が読む） |
| `hub/src/hub.ts`・`hub-parts.ts` | Durable Object の公開する RPC と WebSocket の口。下の部品の組み立て（状態と保管を 1 つずつ作る）は `hub-parts` |
| `hub/src/hub-*.ts` | 配達の規則：`delivery`（配る・終える・転送）・`sending`（受け付け）・`connections`。画面と端末の操作：`artifacts`・`files`・`shared`・`inbox`・`machines`・`people`・`workspaces`・`screens`。誰に何が見えるか・端末がどのワークスペースを使えるかは `visibility` だけが決め、依頼の連鎖と受信の上限は `limits` だけが持つ |
| `hub/src/store-*.ts`・`chat.ts` ほか | 保管（表のまとまりごと。表の定義は、そのクラスが持つ）、ワークスペースと履歴 |
| `hub/src/index.ts`・`*-http.ts`・`access.ts` | Worker の入口、端末の HTTP の口（機械のキーの認証と、値の読み取りは `http-common.ts`） |
| `hub/src/view-kind.ts`・`csv.ts` | ファイルをどう見せるかの判定と、CSV の読み取り（F35）。画面は `admin/file-view-routes`・`file-viewer`・`attachment-views`、アプリからの共有ファイルは `admin/artifact-file-routes` と `client/artifact-files` |
| `hub/src/format.ts` | サーバーの画面とブラウザで同じ表記（大きさ・経過・接続の状態） |
| `hub/src/admin/` | 管理画面。`routes.tsx` は CSP・Origin の確認・ログインと経路の組み付けだけ。経路は `*-routes.tsx`（経路に共通の部品は `common`）、画面は `*-views.tsx`（チャットは `chat-*`：画面・右の欄・ダイアログ。アプリの枠と確認の画面は `artifact-app-views`）。外枠は `layout`・`modal`・`scope`、部品は `view-common`・`data-table`、URL は `paths`、フォームの値は `form`。CSS は `styles/`（`style.ts` が順に連結する。順番に意味がある） |
| `hub/src/client/` | ブラウザで動くスクリプト（`hub/build.mjs` で `hub/public/` にまとめる）。チャットは `chat`（組み立てと読み直し）・`chat-log`（表示と末尾の追従）・`chat-form`（書きかけと送信）・`compose`（宛先）・`suggest`（候補）・`shared-chips`。管理画面への要求とログイン切れは `admin-fetch`、アプリの操作の確認は `artifact-confirm`（操作そのものは `artifact-actions`・`artifact-files`）、モーダルでの表示は `viewer-modal`、読み直しの前後のスクロールの位置は `keep-scroll` |
| `daemon/src/daemon.ts` | 常駐の組み立て：設定、ハブとの接続、停止 |
| `daemon/src/daemon-*.ts` | 状態の持ち主ごと：`delivery`（待ちの列・二度実行しない記録）・`turn`（1 回の処理。失敗の理由は `turn-failure.ts`）・`session-api`（エージェントのセッションの依頼をハブへ）・`sessions`（エージェントの会話）・`requests`（ハブへの問い合わせと返信待ち）・`ipc`（合言葉と経路）・`attachments`・`artifacts`・`shared`（共有ファイル）・`rotation`（キー） |
| `daemon/src/cli.ts`・`cli-*.ts` | `cli.ts` は振り分けだけ。コマンドは `cli-<分野>.ts`、共通の部品は `cli-args`・`cli-io`・`cli-client`・`cli-usage`。受信箱・アーティファクト・共有ファイルの操作は `cli-*` が持ち、手元の MCP も使う |
| `daemon/src/mcp.ts`・`mcp-user.ts` | エージェントと手元の道具。権限が違うので互いに読み込まない（共通は `mcp-server.ts`・`mcp-artifact.ts`。道具の定義と処理は 1 組で持つ。手元の道具の部品は `mcp-user-*`） |
| `daemon/src/autostart.ts`・`launchd.ts`・`systemd.ts`・`daemon-control.ts` | ログイン時の自動起動（macOS と Linux）と、動いている常駐の様子を聞くこと |
| `daemon/src/ipc.ts`・`config.ts`・`store.ts`・`prompt.ts` | UNIX ソケット、設定、会話の ID と記録、エージェントに渡す文 |
| `daemon/src/hub.ts`・`hub-http.ts`・`ws.ts` | ハブとの WebSocket の接続、HTTP（ログインの情報 `HubLogin`・JSON・ファイル）、最小の WebSocket クライアント |
| `daemon/src/attachments.ts`・`received-files.ts`・`paths.ts` | 添えるファイルの確認と OS の制限の中での写し取り、受け取りの置き場（`SYMPATHY_HOME/inbox`）と掃除、フォルダの内側かの判定 |
| `daemon/src/acp/` | ACP の接続と会話、起動の準備（`launch`：OS の制限の規則・環境変数・引数）、起動方法（`profiles`）、開いた後のモードとモデルの指定（`options`）、実行ファイルの探索（`locate`）、pi の RPC の訳し役と拡張（`pi`・`pi-extension`・`dialect`）、許可の回答（`permission`・`command`・`secrets`・`omp`）、OS の制限（`sandbox` が入口。macOS は `seatbelt`、Linux は `bwrap`。守る場所の一覧と読み方は `places`） |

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

- 配備済みのハブがあるので、表の形を変えるときは移行が要る（列の足し方と確かめ方は [開発手順](development.md)）。
