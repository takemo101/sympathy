# 決定の記録

- [利用者の決定](user-decisions.md)：日付つきの表。利用者の言葉をできるだけそのまま。
- ADR：AI の設計の判断。1 判断 1 ファイル。

## ADR の足し方

次の番号で `NNNN-<題>.md` を作り、「決めたこと・理由・採らなかった案・残る限界」を書いて、下の表と利用者の決定の行から結ぶ。覆すときは、古い ADR を消さず、先頭に後継を書く。

| ADR | 題 |
|---|---|
| [0001](0001-acp-owned-sessions.md) | 常駐プログラムが ACP でエージェントを持つ |
| [0002](0002-own-hub-single-do.md) | 独自のハブを Workers と 1 つの Durable Object で作る |
| [0003](0003-typescript-scriptc.md) | TypeScript で書き、scriptc でバイナリにする |
| [0004](0004-permissions-and-sandbox.md) | 許可の回答と OS の制限を重ねる |
| [0005](0005-delivery-and-limits.md) | 配達は再実行しない側に倒し、連鎖に上限を置く |
| [0006](0006-mcp-stdio-tools.md) | 道具は標準入出力の MCP で渡す |
| [0007](0007-subprotocol-auth.md) | 機械のキーは WebSocket のサブプロトコルで渡す |
| [0008](0008-admin-dashboard.md) | 管理画面はサーバー描画で、管理トークンのログイン |
| [0009](0009-own-websocket-client.md) | 常駐の WebSocket は自前で持つ |
| [0010](0010-agent-specific-handling.md) | Codex の読み取り判定と、Claude の長期トークン |
| [0011](0011-chat-screen.md) | チャット画面は断片の定期取得で更新し、会話はセッションごとに分ける |
| [0012](0012-rich-rendering.md) | 本文は画面で無害化して描き、HTML は隔離した枠で動かす |
| [0013](0013-files-on-r2.md) | 成果物は R2 に置き、上限はハブが強制する |
| [0014](0014-agent-state-and-daemons.md) | 追加の 4 エージェントは記録の場所だけを書け、外の常駐につながせない |
| [0015](0015-agent-homes-closed.md) | エージェントの置き場は閉じ、記録と認証だけを開ける |
| [0016](0016-chat-composer-and-modals.md) | 入力欄の宛先・モーダル・セッションの名前 |
| [0017](0017-agent-conversation.md) | 端末どうしの会話はセッションごとの許可制にし、削除は取り消しまで行う |
| [0018](0018-workspace-rules.md) | 端末の振る舞いはワークスペースごとに持ち、権限は狭めるだけにする |
| [0019](0019-reach-and-models.md) | 他の端末への依頼は端末ごとの許可制にし、モデルは端末が出した値から選ぶ |
| [0020](0020-key-rotation-and-access.md) | キーの入れ替えを基本にし、サービストークンはハブ全体の追加にする |
| [0021](0021-device-operations.md) | 端末からの操作は、投稿と、許可した端末のワークスペース操作に限る |
| [0022](0022-invitation.md) | 他の人の利用は招待制にし、招待した人を信頼する |
| [0023](0023-artifacts.md) | 共有アーティファクトは 1 つの HTML と項目ごとの状態にし、通信は許さない |
| [0024](0024-artifact-db-and-api.md) | アプリの表はハブに持ち、外部 API は管理者が登録した接続先だけをハブが呼ぶ |
| [0025](0025-admin-key.md) | 管理者の鍵を持つ端末は、CLI から画面と同じ操作をする。鍵の発行と取り消しは画面だけ |
| [0026](0026-artifact-network.md) | 外部 API の接続先をやめ、管理者が版ごとに外部との通信を許可する |
| [0027](0027-artifact-actions.md) | アプリの送信・保存・リンクは管理画面で本人が確かめる。画面の中のコード実行は作らない |
| [0028](0028-mcp-cli-parity.md) | 手元の MCP は CLI を実行して同じことができる。鍵の入力と任意のファイルの公開は除く |
| [0029](0029-deploy-command.md) | ハブの配備は手元のソースと wrangler のコマンド。トークンと保存データは更新で変えない |
| [0030](0030-access-setup.md) | 画面の Access の設定は、使い捨ての API トークンでアプリを作る |
| [0031](0031-release.md) | CLI は GitHub の Release で配り、install.sh で入れる。MIT で公開する |
| [0032](0032-skill.md) | skill は 1 つにまとめて参照に分け、コマンドと道具の書き忘れはテストで落とす |
| [0033](0033-shared-files.md) | 共有ファイルは添付の保管を使い、版を残して `#名前` で指定する。削除は管理者だけ |
| [0034](0034-service-and-update.md) | 自動起動の操作と更新は、処理中の依頼を止めない。更新は install.sh を実行する |
| [0035](0035-linux.md) | Linux は bubblewrap で制限し、systemd で自動起動する。新しく作る名前は防げない |
| [0036](0036-file-viewer-and-app-files.md) | ファイルを見る画面は組み込み。アプリには、画面が共有ファイルを代わりに読んで渡し、保存は本人が確かめる |
| [0037](0037-react-ui.md) | 管理画面は React と shadcn/ui の 1 ページのアプリ。値は `/admin/api` の JSON、CSP は 1 つ |
