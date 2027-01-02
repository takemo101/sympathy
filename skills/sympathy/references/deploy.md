# ハブの配備と認証

配備と Access の設定は、**リポジトリのソースが要る**（バイナリだけではできない）。利用者の Cloudflare アカウントに作るので、実行前に内容を示して確かめる。

## 準備

- `git clone https://github.com/takemo101/sympathy`、Node.js 24 以上、pnpm、[just](https://just.systems)
- Cloudflare の画面で **R2 を有効**にする（支払い方法の登録が要る）。ハブは保管の合計を 8GB で断るが、R2 側に無料枠で止める設定はないので、同じアカウントでほかにも使うと課金され得る
- Access を使うなら **Zero Trust** を有効にしてチーム名を決める（**Enable Access** があれば押す）

## 配備する

リポジトリの中で（入っていなければ `just deploy`）：

```bash
sympathy deploy                     # 端末で確認を聞く
sympathy deploy --yes               # 確認を利用者に取った後、エージェントが実行する場合
sympathy deploy --dir ~/src/sympathy   # リポジトリの外から
```

- 依存の取得（`pnpm install`）と保存データの確認は、`deploy` が行う。
- 初回はブラウザで Cloudflare のログインが開くことがある。アカウントが複数なら `CLOUDFLARE_ACCOUNT_ID=<id>` を付ける。
- 管理トークンは初回だけ作る。端末で実行すると 1 度だけ表示される。**端末でない実行（エージェント）では、`~/.sympathy/admin-token` に保存される**。中身を読まず、利用者に `pbcopy < ~/.sympathy/admin-token` で控えて削除してもらう。控えをなくしたら、[作り直す](troubleshooting.md#断られたとき)。
- 終わったら `https://<ハブ>/admin` を開いて管理トークンでログインし、端末を追加する（[setup.md](setup.md#端末をつなぐ)）。

## 更新

ハブ → 端末の順。端末を先にすると、新しい指定が古いハブに無視される。

```bash
git pull && sympathy deploy
curl -fsSL https://raw.githubusercontent.com/takemo101/sympathy/main/install.sh | sh   # 各 Mac
sympathy service restart                                                              # 各端末（入れ直したあと。次からは sympathy update）
```

保存データ・管理トークン・設定した値は残る。

## 画面のログインを Cloudflare Access にする（招待制）

管理トークンの代わりに、人ごとにログインする。招待した人と使うときに要る。

**Worker の画面の「Access」タブは使わない**（Worker 全体を守る方式は WebSocket に対応せず、端末が切れる）。次のコマンドは `/admin` だけを守るアプリを作る。

1. 利用者が Cloudflare の My Profile → API Tokens → Create Custom Token で発行する。アカウントの権限は **Access: Apps and Policies の Edit** と **Access: Organizations, Identity Providers, and Groups の Read**。
2. 利用者が自分の端末で実行し、トークンを貼る（保存されない）：

```bash
sympathy access setup --email admin@example.com
sympathy access setup --email admin@example.com --only admin@example.com,guest@example.com   # 通す人を絞る
```

   そのほかの指定：`--url <ハブの URL>`、`--dir <ソース>`、`--yes`（確認を聞かない）。
   - 設定すると、**管理トークンではログインできなくなる**。
   - `--only` は Access のログインを通す人を絞る。招待する人のメールも入れないと、招待しても入れない。省くと、ログインできた人がハブまで届き、使えるかはハブ（招待と承認）が決める。
3. 終わったら、発行した API トークンを削除してもらう。

**招待するなら、ログイン方法を足してもらう。** 新しい Zero Trust の既定は Cloudflare アカウントのメンバーだけで、招待した人は `Cloudflare sign-in is restricted to members of the account` で弾かれる。Zero Trust → Integrations → Identity providers で One-time PIN（か Google）を追加する。招待する人をアカウントのメンバーにはしない。招待は [admin.md](admin.md#人を招待する)。

管理トークンに戻す（利用者が実行）：`pnpm exec wrangler secret delete ACCESS_USER_AUD -c hub/wrangler.jsonc` と `ADMIN_EMAIL` の削除のあと、Access のアプリを消す。

## 端末の接続をサービストークンで守る

任意。**順番を守る**（先にアプリを作ると端末が切れる）。

1. Zero Trust → Access → Service Auth でサービストークンを作る
2. 各 Mac で `sympathy access-token`（利用者が `Client ID` と `Client Secret` を貼る）
3. Zero Trust → Access → Applications で、ハブのホスト名・パス `v1`・Action **Service Auth** の Self-hosted アプリを作る
4. リポジトリで `pnpm exec wrangler secret put ACCESS_AUD -c hub/wrangler.jsonc` と `ACCESS_TEAM_DOMAIN`（利用者が値を入れる）

やめるときは `ACCESS_AUD` を消してから `v1` のアプリを削除する。

## 手元で試す（Cloudflare なし）

```bash
pnpm install && pnpm run demo
```

手元にハブと偽のエージェントの端末を起こし、画面の URL と管理トークンを出す（管理トークンは利用者が見る）。

## やめる

`pnpm exec wrangler delete -c hub/wrangler.jsonc`（**保存データは戻らない**。必ず確かめる）。R2 の `sympathy-files` と Access のアプリは、Cloudflare の画面で消す。

詳しい手順：https://github.com/takemo101/sympathy/blob/main/docs/setup.md
