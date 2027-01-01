# 設定の手順

ハブを Cloudflare に配備し、各 Mac をつないで使い始めるまでの手順。仕様は [features/](features/)、開発者向けは[開発手順](development.md)。

実際の Cloudflare で確かめたのは、ハブの配備と、画面の Access の設定（`sympathy access setup`）。端末のサービストークンと更新の配備は、手元の代役でしか確かめていない。違いがあれば、この文書を直す。

## 1. 事前の準備

配備する Mac：

- macOS、Node.js 24 以上、pnpm、[just](https://just.systems)
- このリポジトリ（`git clone https://github.com/takemo101/sympathy`）

Cloudflare の画面：

- **R2** を有効にする（支払い方法の登録が要る。無料枠は月 10GB で、sympathy の保管の上限は 8GB）
- Access を使うなら、**Zero Trust** を有効にしてチーム名を決め、Access の画面に **Enable Access** のボタンがあれば押す

エージェントを動かす各 Mac：

- 使うエージェントの CLI を入れて、ログインする
- `claude` と `codex` は ACP アダプターも入れる

```bash
npm install -g @agentclientprotocol/claude-agent-acp   # claude を使う場合
npm install -g @agentclientprotocol/codex-acp          # codex を使う場合
```

## 2. ハブを配備する

リポジトリの中で実行する。

```bash
just deploy
```

途中でブラウザが開いて Cloudflare にログインし、配備先のアカウントと URL が表示される。**管理トークンは初回に 1 度だけ表示される**ので控える。

`https://sympathy-hub.<サブドメイン>.workers.dev/admin` を開き、管理トークンでログインする。

## 3. 端末をつなぐ

### インストール

各 Mac で実行する（Apple シリコン）。

```bash
curl -fsSL https://raw.githubusercontent.com/takemo101/sympathy/main/install.sh | sh
```

Intel Mac やソースから入れるときは、リポジトリで `just install`。版は `sympathy -v` で確かめる。

### ログインして登録する

画面の「端末」で端末を追加し、表示されるキーを控える（今だけ表示）。

```bash
sympathy login https://sympathy-hub.<サブドメイン>.workers.dev   # キーを貼って Enter
sympathy claude-token                                            # claude を使う場合（claude setup-token で出したトークン）
sympathy add ~/src/my-app --agent claude --role "実装担当"
sympathy daemon                                                  # まず前面で動かして確かめる
```

- 既定は `read`（プロジェクトを書き換えられない）。書き換えを任せるときだけ `--write` を付ける。`--write` は任意のコマンドとネットワークを許す（[権限と安全](features/safety.md)）。
- `--agent` は `claude`・`codex`・`agy`・`omp`・`opencode`・`pi`・`grok`（[対応するエージェント](features/agents.md)）。

別のターミナルで `sympathy status` が接続中になり、画面の「チャット」で送った指示に返事が来れば、つながっている。

### ログイン時に自動で起こす

前面の `sympathy daemon` を Ctrl-C で止めてから、launchd に登録する。`sympathy service plist` は内容を出すだけで、登録はしない。

```bash
sympathy service plist > ~/Library/LaunchAgents/dev.sympathy.daemon.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.sympathy.daemon.plist
sympathy status
```

登録するとすぐ起動し、以後はログインするたびに起動する。異常終了しても起こし直される。

```bash
launchctl kickstart -k gui/$(id -u)/dev.sympathy.daemon   # 起こし直す
launchctl bootout gui/$(id -u)/dev.sympathy.daemon        # 止めて登録を外す
tail -f ~/.sympathy/daemon.log                            # ログ
```

エージェントを探す `PATH` は、`service plist` を実行したシェルのものが書き込まれる。CLI の場所が変わったら、`bootout` してから登録し直す。

### エージェントに手伝ってもらう

この手順は skill [sympathy](../skills/sympathy/SKILL.md) にもある。入れておくと、エージェントが手順の案内と確認を手伝う（鍵やトークンの入力は、自分の端末で行う）。

```bash
npx skills add takemo101/sympathy --skill sympathy -g
```

## 4. Cloudflare Access（任意）

> **Worker の画面の「Access」タブは使わない。** Worker 全体を守る方式は WebSocket に対応しておらず、端末がつながらなくなる（[Cloudflare の説明](https://developers.cloudflare.com/workers/configuration/cloudflare-access/#protect-one-worker)）。下のように、Zero Trust で**パスを指定した Self-hosted アプリ**を作る。

### 画面のログインを Access にする（招待制）

管理トークンの代わりに、人ごとにログインする。招待した人と使うときに要る（[招待と権限](features/team.md)）。

1. Cloudflare の画面で **API トークン**を発行する（My Profile → API Tokens → Create Custom Token）。権限はアカウントの次の 2 つ
   - Access: Apps and Policies の **Edit**
   - Access: Organizations, Identity Providers, and Groups の **Read**
2. 実行する。聞かれたら、トークンを貼る（画面には出ない。保存しない）

```bash
sympathy access setup --email you@example.com
# 試すだけで、通す人を絞るとき： --only you@example.com,guest@example.com
```

3. 終わったら、発行した API トークンを削除する

`<ハブ>/admin` だけを守るアプリを作り、値を設定する。`/admin` が Access のログインで開き、管理トークンは聞かれなくなる。招待は、画面の「メンバー」でリンクを作り、申し込みを承認する。

- ログイン方法は、Zero Trust → Settings → Authentication で GitHub か Google を足せる。既定のメールのワンタイム PIN でも試せる。
- 既定では、ログインできた人がハブに届き、使えるかはハブが決める。
- 管理トークンの方式に戻すには、`pnpm exec wrangler secret delete ACCESS_USER_AUD -c hub/wrangler.jsonc` と `ADMIN_EMAIL` の削除のあと、Access のアプリを消す。

### 端末の接続をサービストークンで守る

機械のキーに加えて、Access でも端末を確かめる。**順番を守る**（先にアプリを作ると、端末が切れる）。

1. Zero Trust → Access → Service Auth で、サービストークンを作る
2. **各 Mac** で保存する：`sympathy access-token`（`Client ID` と `Client Secret` を空白で区切って貼る）
3. Zero Trust → Access → Applications で **Self-hosted** アプリを作る（ドメインはハブのホスト名）。パスは `v1`、ポリシーの Action は **Service Auth**（Allow ではない）
4. このアプリの Application Audience (AUD) Tag と、チームの URL（上で未設定なら）を設定する

```bash
pnpm exec wrangler secret put ACCESS_AUD -c hub/wrangler.jsonc
pnpm exec wrangler secret put ACCESS_TEAM_DOMAIN -c hub/wrangler.jsonc
```

やめるときは、`ACCESS_AUD` を消してから、`v1` のアプリを削除する。

## 5. 更新する

新しいソースを取ってから、**ハブ → 端末**の順に更新する。端末を先にすると、新しい指定（`--later` など）が古いハブに無視される。

```bash
sympathy deploy                                           # ハブ（just deploy でもよい）
curl -fsSL https://raw.githubusercontent.com/takemo101/sympathy/main/install.sh | sh   # 各 Mac（ソースから入れた Mac は just install）
launchctl kickstart -k gui/$(id -u)/dev.sympathy.daemon   # 各 Mac の常駐を起こし直す
```

管理トークン、保存データ、設定した値は変わらない。

## 6. やめる

各 Mac：

```bash
launchctl bootout gui/$(id -u)/dev.sympathy.daemon
rm ~/Library/LaunchAgents/dev.sympathy.daemon.plist
rm ~/.local/bin/sympathy   # ソースから入れたなら just uninstall でもよい
rm -rf ~/.sympathy      # キー・設定・受け取ったファイルが消える
```

ハブ：`pnpm exec wrangler delete -c hub/wrangler.jsonc` で Worker を削除する。**会話などの保存データは戻らない。** R2 の置き場 `sympathy-files` と Access のアプリは、Cloudflare の画面で消す。

## よくあるエラー

| 表示・症状 | 原因と直し方 |
|---|---|
| `Please enable R2 through the Cloudflare Dashboard [code: 10042]` | R2 が無効。有効にして `just deploy` をやり直す（途中の状態は残らない） |
| `アカウントを CLOUDFLARE_ACCOUNT_ID で指定してください` | アカウントが複数ある。`CLOUDFLARE_ACCOUNT_ID=<id> just deploy` |
| `配備されていません（wrangler の確認で中止した可能性があります）` | `wrangler` の確認に「y」と答えて、やり直す。`git status` で設定の書き換えがないか見る |
| 管理トークンを控え忘れた | `pnpm exec wrangler secret put ADMIN_TOKEN -c hub/wrangler.jsonc` で 32 文字以上を設定し直す（`openssl rand -hex 24`） |
| 画面に「管理画面は使えません」 | 管理トークンが未設定。上の行で設定する |
| 画面に「ログインを確かめられません」 | `ACCESS_TEAM_DOMAIN`・`ACCESS_USER_AUD`・`ADMIN_EMAIL` のどれかが違うか、`/admin` に Access アプリが掛かっていない |
| 画面に「招待が必要です」（管理者なのに） | `ADMIN_EMAIL` がログインに使ったメールと違う |
| 端末がつながらず、`error 1010` が出る | `workers.dev` のブラウザ検査にはじかれた可能性がある（未確認）。表示とログを添えて報告する |
| `access.api.error.not_enabled: Access is not enabled` | Access が無効。[Zero Trust の画面](https://one.dash.cloudflare.com/)で有効にして、同じコマンドをやり直す（ハブは何も変わっていない） |
| ほかの `Cloudflare の API が断りました（403）` | API トークンの権限が足りないか、アカウントが違う |
| `sympathy: command not found` | `~/.local/bin` を `PATH` に入れる |
| 常駐が 30 秒ごとに起動し直す | 未ログインか設定の不備。`~/.sympathy/daemon.log` を見る |
