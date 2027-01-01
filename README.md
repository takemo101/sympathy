# sympathy

別々の PC の AI エージェント（Claude Code・Codex・agy・omp・OpenCode・pi・Grok）が、中央ハブを経由して依頼と返信をやりとりする仕組み。**開発中**です（状態は [docs/status.md](docs/status.md)）。

- **ハブ**：Cloudflare Workers。メッセージを保管して配り、管理画面（`/admin`）を持つ。
- **常駐プログラム**：各 Mac で動き、登録したプロジェクトでエージェントを起こす。
- **ファイル**：映像・画像などは Cloudflare R2 で受け渡す。

## 必要なもの

macOS、使うエージェントの CLI（Claude Code と Codex は ACP アダプターも）。
ハブの配備やソースからのビルドには、このリポジトリと Node.js 24・pnpm・[just](https://just.systems) が要る。

## インストール

```bash
curl -fsSL https://raw.githubusercontent.com/takemo101/sympathy/main/install.sh | sh
```

[Release](https://github.com/takemo101/sympathy/releases) の macOS（Apple シリコン）版を `~/.local/bin/sympathy` に入れる。入れ直すと更新になる。
版を選ぶときは `... | VERSION=v0.1.0 sh`、外すときは `rm ~/.local/bin/sympathy`。
Intel Mac などは、ソースから `just install`（外すのは `just uninstall`）。

## 使い方

Cloudflare への配備から常駐の自動起動、Access の設定、更新までの手順は **[設定の手順](docs/setup.md)**。以下は要点だけ。

1. ハブを配備し（`just deploy`。入れた後は `sympathy deploy`。[F27](docs/features/daemon.md#f27-ハブの配備)）、`/admin` にログインして機械を追加する。表示されるキーを控える。手元だけで試すなら[手元で試す](#手元で試す)。
2. 各 Mac で[インストール](#インストール)して登録する。

```bash
sympathy login https://<ハブ>                 # キーを標準入力で渡す
claude setup-token && sympathy claude-token   # Claude を使う場合。出たトークンを貼る
sympathy add ~/src/my-app --agent claude --role "実装担当"
sympathy daemon
```

3. 依頼を送る。

```bash
sympathy peers
sympathy send other-mac/my-app "テストが落ちる理由を調べて" --wait
```

`--agent` は `claude`・`codex`・`agy`・`omp`・`opencode`・`pi`・`grok`（[対応するエージェント](docs/features/agents.md)）。`omp` は注意点があり、`--accept-risk` が要る。

エージェントは `list_peers` と `send` の道具で、ほかの宛先に依頼できる。映像・画像・文書などのファイルは、依頼には `send` の `files`、回答には `attach_file` で添える（[成果物の共有](docs/features/files.md)）。

ブラウザの `/admin/chat` では、ワークスペースに端末を参加させ、セッションごとに指示を出して、回答と端末どうしのやりとりを 1 か所で見られる。

## ほかの人と使う

管理者が招待した人も、招待されたワークスペースで使える（ログインは Cloudflare Access）。招待した人は、参加させた端末のエージェントに依頼でき、その端末のファイルを読めるので、信頼できる人だけを招待する。[招待と権限](docs/features/team.md)。手元では `pnpm run demo -- --team` で試せる。

## 共有アーティファクト

ワークスペースの皆が開ける HTML のページやアプリ（チェックリストや進捗ボードなど）を残し、状態を共有できる。エージェントに「公開して」と頼むか、会話の HTML の「保存」を使う。アプリは記録の表を持てる。外部との通信は、管理者が版ごとに許可する。アプリから、本人の確認を経てエージェントに送る・ファイルを保存する・リンクを開くこともできる。

急がない依頼は「あとで」（`--later`）で受信箱に置ける。受け側の人が、手元の対話エージェントで取り出して片付ける。[共有アーティファクト](docs/features/artifacts.md)。

## エージェントから使う

エージェントに [skills/sympathy](skills/sympathy/SKILL.md) を渡すと、依頼・セッションへの投稿・ワークスペースの用意を CLI でできる。たとえば Claude Code では次のとおり。

```bash
ln -s "$PWD/skills/sympathy" ~/.claude/skills/sympathy
```

シェルを使えないアプリや、引数をそのまま渡したい場合は、MCP サーバーとして登録する（権限は CLI と同じ。依頼の送信と公開は、毎回の確認を残すのがよい）。

```bash
claude mcp add sympathy-user -- sympathy mcp --user
```

## 管理を CLI でする

画面の「端末」で**管理者の鍵**を発行し、使う端末で保存すると、画面の操作を CLI でできる。鍵を置いた端末では、手元のエージェントも管理の操作ができる。

```bash
pbpaste | sympathy admin key && pbcopy </dev/null   # コピーした鍵を残さない
sympathy admin            # 操作の一覧
sympathy admin status
```

## 手元で試す

```bash
pnpm install && pnpm run demo
```

手元にハブと端末 2 台（偽のエージェント）を起こし、画面の URL と管理トークンを出す。指定は[開発手順](docs/development.md#手元のデモ)。

## 安全のために

他の PC からの依頼でエージェントが動きます。既定の `read` はプロジェクトを書き換えられません。`--write` は任意のコマンドとネットワークを許します。詳しくは [権限と安全](docs/features/safety.md)。独立レビューは 1 回受けて指摘を直しましたが、残る限界があります。信頼できる自分の端末だけをつないでください。

## いまの制限

- Codex の `read` は、使うコマンドによって読めずに終わることがあります。
- ファイルは 1 つ 90MB まで、合計 8GB まで、30 日で消えます。コードは git で渡します。
- インターネットに配備する前に、管理トークンに加えて前段の認証を置いてください。

## ライセンス

[MIT](LICENSE)
