# プロトコル

型と検査の正本は [`shared/protocol.ts`](../shared/protocol.ts)。この文書は意味を定める。

## 接続

- URL：`<ハブ>/v1/connect`（`https` は `wss`）。
- サービストークン方式のハブ（[F18](features/hub-admin.md#f18-端末の認証キーの入れ替えとサービストークン)）には、接続とファイルの要求に `CF-Access-Client-Id`・`CF-Access-Client-Secret` を付ける。
- WebSocket のサブプロトコル：`sympathy.v1` と `key.<機械のキー>`。ハブは `sympathy.v1` を選んで返す。キーが無効なら、upgrade せず 401。
- 1 フレームは 1 つの JSON。256K 文字まで（上限の本文と履歴が JSON のエスケープで膨らんでも入る）。
- 生存確認：常駐は 30 秒ごとに文字列 `ping` を送り、ハブは `pong` を返す（休止を解かない自動応答）。90 秒 `pong` がなければ接続し直す。
- 閉じるコード：`4000` 同じ機械の新しい接続に置き換えた（常駐は終了する）。`4001` 失効。`4002` 不正なフレーム。
- ハブの `GET /health` は `{"ok":true}`。

## フレーム

常駐 → ハブ

| type | 内容 |
|---|---|
| `register` | 接続の直後と、登録が変わったときに送る。`version`（常駐の版）・`projects`（名前・エージェント・アクセス・`description`＝役割の説明。200 字まで、なければ空）と `active`（常駐が持っているメッセージの ID：待ち・処理中・`done-ok` 待ち） |
| `status` | `welcome` のあとと、状態が変わったときに送る。`projects`（名前・`running`・`queued`・`since`・`error`・`activity`）。`error` は直近の失敗の理由（300 字まで。本文は入れない）。`activity` は処理中の作業の種類（`think`・`read`・`search`・`edit`・`execute`・`fetch`・`tool`・`answer`・null）で、変化は 2 秒ごとにまとめて送る |
| `options` | `welcome` のあとと、分かったときに送る。`project`・`options`（`models`・`efforts`。各 `{value,name}`、500 件まで） |
| `send` | 依頼を送る。`ref`・`from`（プロジェクト名か `@cli`）・`to`（宛先）・`body`・`cause`・`files`（添えるファイルの ID。なければ空）。`session`（投稿先。`@cli` からだけ。省略は null） |
| `peers` | 宛先の一覧を求める。`ref` |
| `start` | メッセージの処理を始めた。`id` |
| `rotate` | 次のキーの SHA-256（16 進）。`hash` |
| `done` | 処理が終わった。`id`・`ok`・`body`（依頼なら返信の本文。返信への `done` は空）・`files`（回答に添えるファイルの ID） |

ハブ → 常駐

| type | 内容 |
|---|---|
| `welcome` | `register` への応答。`machine`（この機械の名前）・`rotateDays`（キーを入れ替える間隔の日数。0 はしない） |
| `policy` | 接続中に持ち主が間隔を変えた。`rotateDays` |
| `rotated` | `rotate` を受けた。次のキーでつなぎ直すと、前のキーは無効になる |
| `deliver` | `message` を配る。`history` は、そのセッションの添える発言（`from`・`to`・`body`。セッションがなければ空）。`also` は、同じ指示を同時に受けたほかの宛先（画面からの指示だけ。ほかは空）。`talk` は、このセッションで話しかけてよい相手（50 件まで。許可がなければ空、セッションがなければ null）。`rules` はワークスペースの振る舞い（`common`・`role`・`readOnly`・`attach`・`model`・`effort`。セッションがなければ null） |
| `sent` | `send` の成功。`ref`・`id` |
| `peers` | `ref`・`peers` |
| `done-ok` | `done` を受けた。`id` |
| `cancel` | 配達済みの依頼を取り消す。`id` |
| `error` | `ref`（対応する要求がなければ null）・`code`・`message` |

## 配達の規則

1. `send`：`to` が登録済みの宛先で、自分自身でないこと。`from` がこの機械の登録プロジェクトか `@cli` であること。
2. プロジェクトからの `send` は `cause` が必須で、`cause` は `from` 宛てのメッセージであること。`hop = cause.hop + 1`、`root = cause.root`。`@cli` は `cause` が null で、`hop = 0`、`root = 自分の id`。
3. `hop > 8`、同じ `root` の依頼が 20 件、宛先の未完了が 100 件なら断る。
4. `register` を受けたら、順に：登録プロジェクトを置き換える → `welcome` → この機械宛ての `running` で `active` にないものを失敗で `done` にする → 宛先が登録にない未完了を失敗で `done` にする → `queued` を作成順に `deliver`。`@cli` 宛ては常に有効。
5. `start` は `queued` を `running` にする。`done` は `queued` か `running` を `done` にする（`start` が失われても通る）。どちらも、宛先がこの機械のときだけ。
6. `done`：依頼なら返信（`kind: reply`・`replyTo`・`ok`・`body`・同じ `hop` と `root`）を作って配る。返信なら何も作らない。済んでいる・知らない ID にも `done-ok` を返す（再送のため）。
7. 常駐は `done-ok` が来るまで `done` を持ち、再接続のたびに `register` のあとで送り直す。同じ ID の `deliver` は、持っていれば無視する。
8. `@cli` 宛ての返信は、常駐が記録して、すぐ `done` を返す。常駐は始めた ID をディスクに残し、再起動後に同じ ID が配られたら、実行せず失敗で `done` にする（`start` がハブに届かないまま止まることがある）。
9. 失効した機械、または登録の消えたプロジェクトが送った依頼の返信は、配らずに `done` として残す（同じ名前の別の機械に渡さない）。
10. 持ち主が削除した・止めた、または送り主の失効で消した未完了の依頼は、宛先が接続中なら `cancel` を送る。接続していなかった宛先には、`register` の `active` にあって、ハブにないか `done` の ID へ `cancel` を送る。常駐は、待ちの依頼は捨て、処理中なら中止する。どちらも `done` は送らない。失効した機械が送った依頼は、`running` でも消して `cancel` する。
11. セッション（[F12](features/chat.md#f12-ワークスペースとセッションのチャット)）：メッセージは `session`（なければ null）を持つ。画面からの指示は `from: @owner`・`hop: 0`・新しい連鎖。宛先が複数なら 1 件ずつの依頼にし、全部が 1 つの連鎖を共有する（依頼の数の上限も共有する）。宛先は 16 件まで。`cause` のある `send` と返信は、元の `session` を継ぐ。
12. `@owner` 宛ての返信は配らず `done` で保管する。`session` のある**返信**の `done` は、常駐が回答の文を `body` に入れ、ハブは空でなければ、その端末から `@owner` 宛ての返信（`replyTo` はその返信の id）として保管する。`session` のない返信の `done` の `body` は空で、何も作らない。
13. `history` は、同じ `session` で、そのメッセージより前の、宛先の端末が送り主でも宛先でもない発言を、古い順に新しいものから 20 件・本文の合計 8KB まで。超える本文は切る。画面からの指示では、同じ指示の依頼の全部より前から取る。
14. 受信箱（[F26](features/messaging.md#f26-受信箱あとで対応する依頼)）：`send` の `later: true` の依頼は、配らない（規則 4 の配達と、処理中を失敗にする扱いの対象外。宛先の登録が消えた失敗は同じ）。端末は HTTP で取り出し（`queued` → `running`）、終える（`done` と返信）。回答のメンションは依頼にしない。
15. 端末どうしの会話（[F15](features/chat.md#f15-端末どうしの会話)）：`session` のある `send` は、そのセッションで会話が許可され、`to` がワークスペースの参加者でなければ `not_allowed`。
16. 許可されたセッションで、`ok` の `done` の `body` に `@<宛先>` があれば、参加者ごとに依頼を作る（`from` は回答した端末・`body` は回答の全文・`files` は回答の添付・`cause` は処理したメッセージ・`hop + 1`・同じ `root` と `session`）。自分、同じ `cause` で `send` した相手、依頼への回答なら依頼主は除く。コードと引用の中は数えない。参加者でない・規則 3 を超える相手には作らず、理由を `@owner` 宛ての発言に残す。`history` には、依頼と同じ本文の回答を入れない。
16. 振る舞いの設定（[F16](features/chat.md#f16-ワークスペースの端末の振る舞い)）：ハブは配るたびに、宛先の参加者の設定を `rules` に入れる。常駐は `readOnly` なら登録のアクセスを `read` に狭めて起こし、`attach` が false なら添付を断る。`rules` で権限を広げることはできない。
17. 他の端末への依頼の許可：`session` のない `send`（`@cli` とエージェント）で、宛先が別の端末なら、送り主の端末に持ち主の許可（管理画面の「端末」。既定は不可）がなければ `not_allowed`。`session` のある `send` は規則 14 が決める。同じ端末の中は許可が要らない。
18. キーの入れ替え：`rotate` は次のキーのハッシュを預かるだけで、いまのキーは有効のまま。次のキーで接続したら、それをいまのキーにする。持ち主の再発行は、両方を無効にする（接続は 1008 で閉じる。常駐は終了せず、接続し直す）。

19. セッションの指定（`send.session`）：`@cli` の依頼だけ。セッションがあり、宛先がそのワークスペースの参加者のときに受ける。別の端末へは、規則どおり依頼の許可が要る。

20. 持ち主の違う端末への依頼は、セッションの中でだけ受ける（[F20](features/team.md#f20-招待と人ごとの権限)）。`deliver` の `message.person` は、受ける端末の持ち主と違う人が画面か CLI から頼んだときの名前で、ほかは null。

## ファイル（HTTP）

認証は `Authorization: Bearer <機械のキー>`。

| 要求 | 応答 |
|---|---|
| `POST /v1/files?project=<登録名か @cli>&name=<名前>`（本文はファイルそのもの。`Content-Length` 必須） | 201 `{id,name,size,type}` |
| `GET /v1/files/<id>` | 200 中身。なければ 404 |

ハブは `name` を Unicode の NFC に揃えて保管する。

失敗は `{"error":<code>,"message":<利用者向けの文>}`：401 `unauthorized`・400 `bad_frame`／`unknown_project`・404 `not_found`・411 `length_required`・413 `too_large`・507 `storage_full`。取り寄せは、その端末の持ち主に見える発言の添付と、その端末あて・発のものに限る。

`send` と `done` の `files` は、その機械が送ったファイルの ID。知らない・消えた ID は、`send` では `unknown_file` で断り、`done` では落とす（回答は失わない）。`message.files` は `{id,name,size,type}` の配列で、返信にも持ち主への発言にも付く。共有ファイル（F31）の版には `version` も付く。共有ファイルの版は `send`・`done` の `files` に指定できず、依頼の本文の `#<名前>` で添える。

## 端末の操作（HTTP）

`/v1/workspaces`。認証は接続と同じ（`Authorization: Bearer <機械のキー>` と、要求するハブではサービストークン）。本文と応答は JSON。

| 要求 | 内容 | 必要な許可 |
|---|---|---|
| `GET /v1/workspaces` | ワークスペース・参加者・セッション。指示と役割は、操作を許可した端末にだけ | 操作、または依頼 |
| `POST /v1/workspaces` | 作成。`name` → `id` | 操作 |
| `POST /v1/workspaces/:id` | `name`・`instructions` のうち指定したもの | 操作 |
| `POST /v1/workspaces/:id/members` | `add`・`remove`（宛先の並び） | 操作 |
| `POST /v1/workspaces/:id/member` | `address` と、`role`・`readOnly`・`attach`・`model`・`effort` | 操作 |
| `POST /v1/workspaces/:id/sessions` | 作成。`title`・`talk` → `id` | 操作 |
| `POST /v1/workspaces/:id/sessions/:session` | `title`・`talk` | 操作 |

## 共有アーティファクト（HTTP）

`/v1/artifacts`。認証は接続と同じ。エージェントは常駐が `session` と `project` を付けて呼び（そのセッションに参加しているものだけ）、CLI は `workspace` か ID で呼ぶ（依頼か操作の許可が要る）。指定は、GET は問い合わせ文字列、POST は本文。

| 要求 | 内容 |
|---|---|
| `GET /v1/artifacts` | `artifacts`（一覧。`network` は外部との通信を許可した版か null） |
| `POST /v1/artifacts` | 公開。`name`・`html`・`id`（版を足すとき）・`base`（元の版。別の版が出ていたら断る。番号でも null でもない値は 400）→ `id`・`version` |
| `GET /v1/artifacts/:id` | 最新の版の `html` と `version` |
| `GET /v1/artifacts/:id/errors` | `version` と `errors`（開いた画面のエラー：`text`・`by`・`at`） |
| `GET /v1/artifacts/:id/state` | `revision` と `state` |
| `POST /v1/artifacts/:id/state` | `key` と `value`（JSON の文字列。null で消す） |
| `POST /v1/artifacts/:id/db` | `request`（表の操作の JSON の文字列：`op`・`collection` と、`id`・`data`・`where`・`sort`・`desc`・`limit`・`offset`）→ `result`（JSON の文字列） |

## 共有ファイル（HTTP）

`/v1/shared`（F31）。認証と、使えるワークスペースの決め方は、共有アーティファクトと同じ（エージェントは `session` と `project`、CLI は `workspace`）。本体は「ファイル（HTTP）」で受け渡す。

| 要求 | 内容 |
|---|---|
| `GET /v1/shared` | `files`：名前ごとの最新の版（`name`・`version`・`fileId`・`size`・`type`・`by`・`updatedAt`） |
| `GET /v1/shared/file?name=` | `name`・`version`・`file`（`{id,name,size,type,version}`。中身は `GET /v1/files/<id>`） |
| `POST /v1/shared` | 保存。`name`・`file`（その宛先が同じ名前で上げた ID）・`base`（直した元の版。新しく作るなら null）→ 201 `version`。違えば 409 `conflict`（上げたものは捨てる） |

## 監視

- ハブは、機械ごとの接続開始・切断の時刻・常駐の版と、接続の出来事（接続・切断・置き換え・失効。新しい 100 件）を持つ。
- 最終応答は、`ping` への自動応答の時刻（`getWebSocketAutoResponseTimestamp`）を使う。休止は解かない。接続はあるが 90 秒応答がない機械は「応答なし」とする。
- 切断した機械のプロジェクトの状態は、表示しない。

## エラーの code

`bad_frame`・`unknown_peer`・`self_send`・`unknown_project`・`bad_cause`・`hop_limit`・`chain_limit`・`busy`・`too_large`・`unknown_file`・`not_allowed`。

## 管理の操作（HTTP）

`/v1/admin`。認証は `Authorization: Bearer <管理者の鍵>` だけ（機械のキーは使えない。Cloudflare Access を要求するハブでは、`/v1` と同じくサービストークンも要る）。POST の本文は JSON。CLI は `sympathy admin`（F24）。

| 経路 | 内容 |
|---|---|
| `GET /overview` | 端末・プロジェクト・接続の記録・鍵の一覧 |
| `POST /machines`、`POST /machines/:name`、`…/rekey`、`…/revoke` | 追加（`name` → `key`）、許可と間隔（`manage`・`reach`・`rotateDays`）、再発行、失効 |
| `/workspaces…` | 「端末の操作（HTTP）」と同じ形。加えて `…/:id/delete`、`…/sessions/:sid/{delete,send,stop,models}`（`send` は `to`・`body`） |
| `GET /messages`、`GET /messages/:id`、`POST /messages/:id/delete` | 会話の履歴（`workspace`・`session` で絞る） |
| `GET /files`、`POST /files/:id/delete` | ファイル |
| `GET /people`、`POST /people/{invite,approve,reject,workspaces,remove}` | メンバーと招待。`invite` は `path`（招待リンクの経路）を返す |
| `GET /artifacts?workspace=`、`POST /artifacts/:id/delete` | アーティファクト |
| `GET /shared?workspace=`、`POST /shared/delete` | 共有ファイル（`workspace`・`name`） |
| `POST /artifacts/:id/network` | `version` の版に外部との通信を許す。省くと取り消す |

鍵の発行と取り消しの経路は、ここにはない（画面だけ）。

## 受信箱（HTTP）

機械のキーで呼ぶ。扱えるのは、この端末あての「あとで」の依頼だけ。

| 口 | すること |
|---|---|
| `GET /v1/inbox?project=` | 未完了の一覧（`items`。`project` を省くと全プロジェクト） |
| `POST /v1/inbox/:id/take` | 対応中にして返す（`item`） |
| `POST /v1/inbox/:id/done` | `ok`・`body`（16KB まで、空は不可）で終える。送り主に返信する |

終わった・取り消された・別の端末あての id は 404。
