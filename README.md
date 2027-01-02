# sympathy

別々の Mac で動く AI エージェントが、依頼と返事をやりとりできるようにするツールです。

たとえば、手元の Mac から、別の Mac の Codex に「テストが落ちる理由を調べて」と頼んで、返事を受け取れます。ブラウザの画面から、複数の Mac のエージェントにまとめて指示することもできます。

```mermaid
flowchart LR
  A["Mac A<br>常駐プログラム＋エージェント"] <--> H["ハブ<br>Cloudflare Workers"]
  B["Mac B<br>常駐プログラム＋エージェント"] <--> H
  U["ブラウザの画面"] <--> H
```

- **ハブ**：依頼と返事を預かって配ります。自分の Cloudflare アカウントに立てます。
- **常駐プログラム**：各 Mac で動き、依頼が届くと、登録したフォルダでエージェントを起こします。

対応するエージェント：Claude Code・Codex・agy・omp・OpenCode・pi・Grok

**開発中です。** どこまで確かめたかは [実装の状態](docs/status.md) にあります。

## できること

| 機能 | 内容 |
|---|---|
| 依頼を送る | 別の Mac のエージェントに頼み、返事を受け取ります。急がない依頼は、受信箱に置いておけます |
| 画面でまとめて指示する | 複数の Mac をワークスペースに集めて指示し、回答とエージェントどうしの会話を 1 か所で見ます |
| ファイルを渡す | 映像・画像・文書などを添えられます（コードは git で渡します） |
| ファイルを共有して直す | 版を残す共有ファイルを置き、依頼の本文に `#名前` と書いて読み書きさせます |
| ページを共有する | チェックリストや進捗ボードなどの HTML を公開して、皆で使います |
| 人を招待する | Cloudflare Access のログインで、信頼できる人と一緒に使います |

## 必要なもの

- **エージェントを動かす端末**：macOS（Apple シリコン）か Linux（x64・arm64、glibc 系）と、使うエージェントの CLI（ログイン済み）。Linux は `bubblewrap` も要ります（`sudo apt install bubblewrap`）
  - Claude Code と Codex は、ACP アダプターも入れます：`npm install -g @agentclientprotocol/claude-agent-acp`／`npm install -g @agentclientprotocol/codex-acp`
- **ハブを立てる人**：Cloudflare のアカウント（ファイル置き場の R2 を有効にするため、支払い方法の登録が要ります）
- **ハブを立てる Mac**：Node.js 24 以上・pnpm・[just](https://just.systems)

## はじめる

ハブを 1 回立てて、使う Mac を 1 台ずつつなぎます。

### 1. ハブを立てる（最初に 1 回だけ）

```bash
git clone https://github.com/takemo101/sympathy && cd sympathy
just deploy
```

表示される**管理トークン**を控え（このときだけ表示されます）、`https://sympathy-hub.<サブドメイン>.workers.dev/admin` を開いてログインします。

### 2. 各 Mac に CLI を入れる

```bash
curl -fsSL https://raw.githubusercontent.com/takemo101/sympathy/main/install.sh | sh
# 次からの更新は sympathy update
```

macOS（Apple シリコン）と Linux（x64・arm64）の版を `~/.local/bin/sympathy` に入れます。もう一度実行すると更新になります。
Intel Mac は、このリポジトリで `just install` を実行してください。Linux の `write` は macOS より守りが弱いので、[権限と安全](docs/features/safety.md#linux-の違い)を読んでください。

### 3. 端末を登録する

画面の「端末」で端末を追加し、表示されるキー（このときだけ表示）を、その Mac で貼ります。

```bash
sympathy login https://sympathy-hub.<サブドメイン>.workers.dev
```

ほかの Mac へ依頼を送る端末は、画面の端末の設定で**「他の端末への依頼」を許可**してください（初めは不可です）。

### 4. フォルダを登録して、常駐を起こす

依頼で動くのは、登録したフォルダだけです。

```bash
sympathy add ~/src/my-app --agent claude --role "実装担当"
sympathy claude-token      # Claude を使う場合：claude setup-token で出したトークンを貼る
sympathy service install   # 常駐を起こし、次からはログイン時に自動で起こす
sympathy doctor            # 足りないものがないかを調べる
```

`sympathy status` が「接続中」になれば、つながっています。詳しくは[設定の手順](docs/setup.md#ログイン時に自動で起こす)にあります。

### 5. 依頼する

```bash
sympathy peers                                                    # 宛先の一覧
sympathy send mac-mini/my-app "テストが落ちる理由を調べて" --wait    # 返事を待つ
sympathy send mac-mini/my-app "README を見直して" --later           # 受信箱に置く
```

画面の「チャット」からも指示できます。

## エージェントに手伝ってもらう

### skill を入れる（おすすめ）

配備の手伝い、端末の接続、MCP の登録、依頼の送信、管理、困ったときの対応まで、エージェントが案内できるようになります。

```bash
npx skills add takemo101/sympathy --skill sympathy -g    # 入れる・更新する
```

このリポジトリを取っている場合は、リンクでも入れられます：`ln -s "$PWD/skills/sympathy" ~/.claude/skills/sympathy`

### MCP で使う

エージェントの道具として、依頼の送受信やアーティファクトの公開ができます。

```bash
claude mcp add -s user sympathy-user -- ~/.local/bin/sympathy mcp --user
```

Codex・omp などの登録方法は [MCP の登録](skills/sympathy/references/mcp.md)を見てください。

## 詳しい使い方

| したいこと | 読むもの |
|---|---|
| 配備、常駐、更新、削除、よくあるエラー | [設定の手順](docs/setup.md) |
| 画面のログインを Access にする、人を招待する | [設定の手順 4](docs/setup.md#4-cloudflare-access任意)、[招待と権限](docs/features/team.md) |
| 画面（ワークスペース・セッション・端末どうしの会話） | [チャット画面](docs/features/chat.md) |
| 依頼の決まりと受信箱 | [メッセージ](docs/features/messaging.md) |
| ファイルを渡す、共有ファイル | [成果物の共有](docs/features/files.md) |
| 共有アーティファクト | [共有アーティファクト](docs/features/artifacts.md) |
| 管理の操作を CLI でする | [管理の操作](skills/sympathy/references/admin.md) |
| エージェントごとの違い | [対応するエージェント](docs/features/agents.md) |

## 安全のために

> [!WARNING]
> 他の Mac からの依頼で、あなたの Mac のエージェントが動きます。信頼できる自分の端末と人だけをつないでください。

- 登録の既定は `read` で、フォルダを書き換えられません。`--write` は、任意のコマンドとネットワークを許します。
- 招待した人は、参加させた端末のエージェントに依頼でき、その端末のファイルを読めます。
- 鍵やトークンを、エージェントとの会話や依頼の本文に貼らないでください。
- インターネットに配備する前に、管理トークンに加えて Cloudflare Access などの認証を置いてください。
- エージェントは OS の制限（macOS は Seatbelt、Linux は bubblewrap）の中で起こします。残る限界があります（Linux の `write` は macOS より弱い）。[権限と安全](docs/features/safety.md)を読んでください。

## いまの制限

- Codex の `read` は、使うコマンドによって読めずに終わることがあります。
- ファイルは 1 つ 90MB まで、合計 8GB まで。添付は 30 日で消え、共有ファイルは消すまで残ります。
- 更新は、ハブ → 各 Mac の順に行います。

## 開発

Cloudflare を使わずに手元で試せます。偽のエージェントの端末 2 台とハブを起こします（`-- --team` で招待の画面も試せます）。

```bash
pnpm install && pnpm run demo
```

文書の案内は [docs/README.md](docs/README.md)、開発の規約は [AGENTS.md](AGENTS.md) にあります。

## ライセンス

[MIT](LICENSE)
