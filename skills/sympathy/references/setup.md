# 導入：CLI・端末の接続・常駐

macOS だけで動く。全体の流れは、ハブを配備する（[deploy.md](deploy.md)、1 回だけ）→ 各 Mac で CLI を入れる → 端末を登録してログイン → プロジェクトを登録 → 常駐。

## CLI を入れる・更新する

```bash
curl -fsSL https://raw.githubusercontent.com/takemo101/sympathy/main/install.sh | sh
```

- `~/.local/bin/sympathy` に入る（`PATH` に無ければ足す）。版の指定は `... | VERSION=v0.1.0 sh`。
- 配布は Apple シリコン版だけ。Intel Mac は、リポジトリを取って `just install`（Node.js 24・pnpm・just が要る）。
- 更新は同じコマンド。**ハブを先に更新してから端末**（[deploy.md](deploy.md#更新)）。入れた後は常駐を起こし直す。
- 起こし直す前に `sympathy status` を見て、「処理中」があれば利用者に確かめる（途中の依頼は失敗の返信になる）。

## 端末をつなぐ

1. **この端末のキーを作る**（管理者が行う）。画面 `https://<ハブ>/admin` の「端末」で追加するか、[admin.md](admin.md) の `sympathy admin machine add`。キーは今だけ表示される。
2. **ログイン**（利用者が自分の端末で実行し、キーを貼る）：

```bash
sympathy login https://sympathy-hub.<サブドメイン>.workers.dev
```

   キーをコピー済みで頼まれたら、`pbpaste | sympathy login <URL> && pbcopy </dev/null`。
3. **claude を使う場合**：利用者が `claude setup-token` を実行し、出たトークンを `sympathy claude-token` に貼る（空で削除）。
4. **Access のサービストークンで守るハブの場合**：利用者が `sympathy access-token` に `Client ID` と `Client Secret` を空白で区切って貼る（[deploy.md](deploy.md#端末の接続をサービストークンで守る)）。
5. **エージェントの CLI** を入れてログインしておく（sympathy は取ってこない）。`claude` と `codex` は ACP アダプターも要る：

```bash
npm install -g @agentclientprotocol/claude-agent-acp
npm install -g @agentclientprotocol/codex-acp
```

## プロジェクトを登録する

依頼で動かせるのは、登録したフォルダだけ。宛先は `<機械>/<名前>` になる。

```bash
sympathy add ~/src/my-app --agent claude --name my-app --role "実装担当"   # 読み取りだけ
sympathy add ~/src/video --agent codex --write                           # 書き込みとコマンドを許す
sympathy list
sympathy remove my-app
```

- `--agent` は `claude`・`codex`・`agy`・`omp`・`opencode`・`pi`・`grok`。`omp` は `--accept-risk` が要る（他の PC からの依頼で認証情報にコマンドを仕込まれるおそれを承知する指定）。
- 既定は `read`。`--write` は利用者が望むときだけ。
- `--name` は小文字の英数字と `-` `_` で 32 字まで（省くとフォルダ名）。ホームやその上は登録できない。

別の端末へ依頼を送るには、送る側の端末に「他の端末への依頼」の許可が要る（画面の「端末」の設定。既定は不可）。

## 常駐

まず前面で確かめる（Ctrl-C で止める）：

```bash
sympathy daemon
```

別の端末で `sympathy status` が「接続中」になれば成功。次に、ログイン時に自動で起こす（launchd）：

```bash
sympathy service plist > ~/Library/LaunchAgents/dev.sympathy.daemon.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.sympathy.daemon.plist
sympathy status
```

- plist には、実行したシェルの `PATH` と `SYMPATHY_HOME` が書き込まれる。エージェントのシェルが利用者の普段と違うときは、利用者に実行してもらう。`SYMPATHY_HOME` が意図せず設定されていないか確かめる。
- 起こし直す：`launchctl kickstart -k gui/$(id -u)/dev.sympathy.daemon`
- 止めて登録を外す：`launchctl bootout gui/$(id -u)/dev.sympathy.daemon`
- ログ：`~/.sympathy/daemon.log`
- エージェントの CLI の場所が変わったら、`bootout` して plist を作り直す。

## やめる

```bash
launchctl bootout gui/$(id -u)/dev.sympathy.daemon
rm ~/Library/LaunchAgents/dev.sympathy.daemon.plist
rm ~/.local/bin/sympathy          # ソースから入れたなら just uninstall でもよい
rm -rf ~/.sympathy                # キー・設定・受け取ったファイルが消える。利用者に確かめる
```
