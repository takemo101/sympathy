# 導入：CLI・端末の接続・常駐

macOS（Apple シリコン）と Linux（x64・arm64）で動く。全体の流れは、ハブを配備する（[deploy.md](deploy.md)、1 回だけ）→ 各 Mac で CLI を入れる → 端末を登録してログイン → プロジェクトを登録 → 常駐。

## CLI を入れる・更新する

```bash
curl -fsSL https://raw.githubusercontent.com/takemo101/sympathy/main/install.sh | sh
```

- `~/.local/bin/sympathy` に入る（`PATH` に無ければ足す）。版の指定は `... | VERSION=v0.1.0 sh`。
- Linux は先に `bubblewrap` を入れる（`sudo apt install bubblewrap`）。`write` の守りは macOS より弱い（新しい `.claude/`・`.git/hooks` を作れる）ので、利用者に伝える。
- Intel Mac は、リポジトリを取って `just install`（Node.js 24・pnpm・just が要る）。
- 更新は `sympathy update`（v0.1.1 までは同じ `curl` のコマンド）。**ハブを先に更新してから端末**（[deploy.md](deploy.md#更新)）。
  - `--check` は調べるだけ。`--version v0.1.2` で版を指定、`--no-restart` は常駐を起こし直さない。
  - 自動起動の常駐は、暇なら自動で起こし直す。処理中の依頼があれば起こし直さないので、終わったら `sympathy service restart`。

## そろっているかを調べる

```bash
sympathy doctor
```

OS の制限・ハブへのログイン・常駐・エージェントと ACP アダプター・登録したフォルダを調べる。`✗` があると終了コード 1。何も変えない。

## 端末をつなぐ

1. **この端末のキーを作る**（管理者が行う）。画面 `https://<ハブ>/admin` の「端末」で追加するか、[admin.md](admin.md) の `sympathy admin machine add`。キーは今だけ表示される。
2. **ログイン**（利用者が自分の端末で実行し、キーを貼る）：

```bash
sympathy login https://sympathy-hub.<サブドメイン>.workers.dev
```

   キーをコピー済みで頼まれたら、macOS は `pbpaste | sympathy login <URL> && pbcopy </dev/null`（Linux は利用者が自分で貼る）。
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

別の端末で `sympathy status` が「接続中」になれば成功。次に、ログイン時に自動で起こす（前面の常駐は Ctrl-C で止めてから）：

```bash
sympathy service install     # 登録して、すぐ起こす
sympathy service status
sympathy service restart
sympathy service uninstall
```

- Linux は systemd のユーザーサービス。ログインしていない間も動かすなら、利用者が `loginctl enable-linger` を実行する。

- 登録する内容（`sympathy service plist`）には、実行したシェルの `PATH` と `SYMPATHY_HOME` が書き込まれる。エージェントのシェルが利用者の普段と違うときは、利用者に実行してもらう。`SYMPATHY_HOME` が意図せず設定されていないか確かめる。
- `restart`・`uninstall`・登録し直しは、処理中の依頼があると断る。`--force` はその依頼を失敗にするので、利用者に確かめる。
- ログ：`~/.sympathy/daemon.log`
- エージェントの CLI の場所が変わったら、`sympathy service install` をもう一度。

## やめる

```bash
sympathy service uninstall
rm ~/.local/bin/sympathy          # ソースから入れたなら just uninstall でもよい
rm -rf ~/.sympathy                # キー・設定・受け取ったファイルが消える。利用者に確かめる
```
