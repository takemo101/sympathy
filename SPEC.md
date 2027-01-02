# sympathy 仕様

## 1. 位置づけ

別々の PC にある AI エージェント（Claude Code・Codex ほか。[F14](docs/features/agents.md#f14-対応するエージェント)）が、中央ハブを経由して依頼と返信をやりとりする。利用者が端末の間で質問と回答を書き写す手間をなくす。ハブには管理者が 1 人いて、1 人で使うか、招待した人と一緒に使う（[F20](docs/features/team.md#f20-招待と人ごとの権限)）。

各 PC の常駐プログラムが、登録したプロジェクトでエージェントを ACP（Agent Client Protocol）で起こす。利用者が手元で開いている画面には割り込まない。

## 2. 用語

| 語 | 意味 |
|---|---|
| ハブ | メッセージを保管し配る中央のサーバー（Cloudflare Workers） |
| 機械 | ハブに接続する PC。名前と機械のキーを持つ |
| 常駐プログラム | 機械で動く `sympathy daemon` |
| プロジェクト | 常駐プログラムに登録したフォルダ。名前・エージェント・アクセス（`read`／`write`）を持つ |
| 宛先 | `<機械>/<プロジェクト>`。CLI からの送り主は `<機械>/@cli` |
| 依頼・返信 | メッセージの 2 種類。返信は依頼の結果で、返信への自動返信はない |
| 連鎖 | 1 つの依頼から派生した依頼と返信のまとまり（`root` が同じ） |

## 3. 機能要件

状態は [docs/status.md](docs/status.md)。

| F-ID | 機能 | 本文 |
|---|---|---|
| F1 | 機械の登録と認証 | [messaging](docs/features/messaging.md#f1-機械の登録と認証) |
| F2 | 宛先の一覧 | [messaging](docs/features/messaging.md#f2-宛先の一覧) |
| F3 | 依頼と返信の配達 | [messaging](docs/features/messaging.md#f3-依頼と返信の配達) |
| F4 | 連鎖の上限 | [messaging](docs/features/messaging.md#f4-連鎖の上限) |
| F5 | ハブの管理画面 | [hub-admin](docs/features/hub-admin.md#f5-ハブの管理画面) |
| F6 | CLI | [daemon](docs/features/daemon.md#f6-cli) |
| F7 | 常駐プログラムとセッション | [daemon](docs/features/daemon.md#f7-常駐プログラムとセッション) |
| F8 | エージェントに渡す道具 | [daemon](docs/features/daemon.md#f8-エージェントに渡す道具) |
| F9 | 権限と OS の制限 | [safety](docs/features/safety.md#f9-権限と-os-の制限) |
| F10 | launchd の設定の出力 | [daemon](docs/features/daemon.md#f10-launchd-の設定の出力) |
| F11 | 端末の監視 | [hub-admin](docs/features/hub-admin.md#f11-端末の監視) |
| F12 | ワークスペースとセッションのチャット | [chat](docs/features/chat.md#f12-ワークスペースとセッションのチャット) |
| F13 | 成果物の共有 | [files](docs/features/files.md#f13-成果物の共有) |
| F14 | 対応するエージェント | [agents](docs/features/agents.md#f14-対応するエージェント) |
| F15 | 端末どうしの会話 | [chat](docs/features/chat.md#f15-端末どうしの会話) |
| F16 | ワークスペースの端末の振る舞い | [chat](docs/features/chat.md#f16-ワークスペースの端末の振る舞い) |
| F17 | モデルと思考の深さ | [chat](docs/features/chat.md#f17-モデルと思考の深さ) |
| F18 | 端末の認証：キーの入れ替えとサービストークン | [hub-admin](docs/features/hub-admin.md#f18-端末の認証キーの入れ替えとサービストークン) |
| F19 | 端末からの投稿とワークスペースの操作 | [device-ops](docs/features/device-ops.md#f19-端末からの投稿とワークスペースの操作) |
| F20 | 招待と、人ごとの権限 | [team](docs/features/team.md#f20-招待と人ごとの権限) |
| F21 | 共有アーティファクト | [artifacts](docs/features/artifacts.md#f21-共有アーティファクト) |
| F22 | アプリの表と外部との通信 | [artifacts](docs/features/artifacts.md#f22-アプリの表と外部との通信) |
| F23 | 手元の対話エージェント向けの MCP | [device-ops](docs/features/device-ops.md#f23-手元の対話エージェント向けの-mcp) |
| F24 | 管理者の鍵での CLI 操作 | [device-ops](docs/features/device-ops.md#f24-管理者の鍵での-cli-操作) |
| F25 | アプリの操作と、エージェントとのやりとり | [artifacts](docs/features/artifacts.md#f25-アプリの操作とエージェントとのやりとり) |
| F26 | 受信箱（あとで対応する依頼） | [messaging](docs/features/messaging.md#f26-受信箱あとで対応する依頼) |
| F27 | ハブの配備 | [daemon](docs/features/daemon.md#f27-ハブの配備) |
| F28 | Access の設定 | [daemon](docs/features/daemon.md#f28-access-の設定) |
| F29 | 版とリリース | [daemon](docs/features/daemon.md#f29-版とリリース) |
| F30 | sympathy の skill | [device-ops](docs/features/device-ops.md#f30-sympathy-の-skill) |
| F31 | 共有ファイル | [files](docs/features/files.md#f31-共有ファイル) |
| F32 | そろっているかの診断 | [daemon](docs/features/daemon.md#f32-そろっているかの診断) |
| F33 | ログイン時の自動起動 | [daemon](docs/features/daemon.md#f33-ログイン時の自動起動) |
| F34 | CLI の更新 | [daemon](docs/features/daemon.md#f34-cli-の更新) |
| F35 | ファイルを見る画面 | [files](docs/features/files.md#f35-ファイルを見る画面) |

## 4. 非機能要件

| ID | 要件 |
|---|---|
| N1 | 常駐プログラムと CLI は、macOS（Apple シリコン）と Linux（x64・arm64、glibc）で動く 1 つのバイナリ（scriptc）。同じソースは Node.js 24 でも動く |
| N2 | ハブは Cloudflare Workers の無料プランで動く構成にする（Durable Object は 1 つ、WebSocket の休止を使う） |
| N3 | 平文の通信は loopback だけ。それ以外のハブは `https://` |
| N4 | メッセージの本文をサーバー・常駐のログに出さない |
| N5 | 秘密（キー・管理トークン）をリポジトリに置かない |

## 5. 対象外

- Windows の常駐プログラム
- クラウドのエージェント（Dynamic Workers・コンテナ）。呼び出し型の届け方は、要るときに足す
- 利用者が開いている端末の会話への割り込み
- コードの転送（git で渡す）
- 90MB を超えるファイル
- 機械どうしのペアリング（同じ持ち主の機械は互いに送れる）・招待していない人の利用
- 端から端までの暗号化（ハブは本文を読める）
- タスク管理・実行順の調整

## 6. 未決事項

| 項目 | 内容 |
|---|---|
| クラウドへの配備 | 利用者の Cloudflare アカウントへの `wrangler deploy` は、依頼があるときに行う |
| リポジトリの公開 | GitHub のリモート・ライセンスは未定 |

利用者の決定は [docs/decisions/user-decisions.md](docs/decisions/user-decisions.md)。
