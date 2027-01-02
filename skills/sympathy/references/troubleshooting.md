# 困ったとき

最初に見るもの：

```bash
sympathy -v
sympathy status
sympathy log -n 20
tail -n 30 ~/.sympathy/daemon.log
launchctl print gui/$(id -u)/dev.sympathy.daemon | grep -E "state|pid|last exit"
```

## まず `sympathy doctor`

足りないもの・止まっているものと、直し方を出す（何も変えない）。

## CLI と常駐

Linux で `bubblewrap` が使えないときは、入っているかと、Ubuntu 23.10 以降の AppArmor の制限（`sysctl kernel.apparmor_restrict_unprivileged_userns`）を確かめる。ログは `~/.sympathy/daemon.log`。

| 症状 | 原因と直し方 |
|---|---|
| `sympathy: command not found` | `~/.local/bin` を `PATH` に入れる |
| `常駐プログラムが動いていません` | `sympathy daemon` か launchd を起こす。常駐が動いているのに出るなら、いまのシェルの `SYMPATHY_HOME` が常駐と違う（`echo $SYMPATHY_HOME`） |
| 常駐が 30 秒ごとに起動し直す | 未ログインか設定の不備。`daemon.log` を見る |
| `ハブの応えが JSON ではありません` | `sympathy login` の URL がハブのものか。Cloudflare Access を使うなら `sympathy access-token` を保存したか |
| `接続していません` | ハブの URL、キーの失効、Access のサービストークンを確かめる |
| `error 1010` でつながらない | `workers.dev` のブラウザ検査にはじかれた可能性（未確認）。表示とログを添えて報告する |
| `先に sympathy login` | [setup.md](setup.md#端末をつなぐ) |
| `キーの形が違います` | コピーしたキーそのままを渡していない |
| 返事がない | `peers` で相手が接続中か、相手の `status` で処理中・直近の失敗を確かめる。同じ依頼を送り直さない |
| エージェントを起こせない（失敗の返信） | 相手の Mac にエージェントの CLI（claude・codex はアダプターも）とログインがあるか、自動起動の `PATH` に入っているか（`sympathy doctor`） |

## 断られたとき

| 言われること | すること |
|---|---|
| 許可する必要があります／他の端末への依頼が許可されていません | 管理者か持ち主に、画面の端末の設定で許可してもらう。回り道をしない |
| 参加者ではありません | `workspaces` で参加者を確かめる。足すのは利用者の依頼があるときだけ |
| そのセッションはありません | `workspaces` で ID を確かめる |
| 画面に「招待が必要です」（管理者なのに） | `ADMIN_EMAIL` がログインのメールと違う |
| 画面に「ログインを確かめられません」 | `ACCESS_TEAM_DOMAIN`・`ACCESS_USER_AUD`・`ADMIN_EMAIL` のどれかが違うか、`/admin` に Access アプリがない |
| 画面に「管理画面は使えません」／管理トークンを忘れた | 利用者がリポジトリで `pnpm exec wrangler secret put ADMIN_TOKEN -c hub/wrangler.jsonc`（32 文字以上） |

## 配備

| 表示 | 直し方 |
|---|---|
| `Please enable R2 through the Cloudflare Dashboard [code: 10042]` | R2 を有効にしてやり直す |
| `アカウントを CLOUDFLARE_ACCOUNT_ID で指定してください` | `CLOUDFLARE_ACCOUNT_ID=<id> sympathy deploy` |
| `sympathy のソースが見つかりません` | リポジトリの中で実行するか `--dir` |
| `配備されていません（wrangler の確認で中止した可能性があります）` | `wrangler` の確認に y と答える。`git status` で設定の書き換えを確かめる |
| `access.api.error.not_enabled` | Zero Trust の画面で Access を有効にして、同じコマンドをやり直す |
| `Cloudflare の API が断りました（403）` | API トークンの権限かアカウントが違う |

直らないときは、版・コマンド・表示（鍵と個人の情報は消す）を添えて https://github.com/takemo101/sympathy/issues に報告する。
