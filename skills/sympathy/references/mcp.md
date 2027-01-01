# MCP の登録

`sympathy mcp --user` は、手元の対話エージェント向けの MCP サーバー。権限は CLI と同じ（この端末のキー、管理者の鍵があれば管理も）。

- 常駐が依頼で起こすエージェントには自動で付くので、**登録するのは利用者が自分で使うアプリだけ**。名前は `sympathy-user`。
- 先に `sympathy status` が接続中であることを確かめる。
- コマンドは**フルパス**で登録する（アプリから起こすと `PATH` が短いことがある）：`~/.local/bin/sympathy`。`command -v sympathy` で確かめる。
- 設定ファイルを直接書くときは、既存の内容を保って追記する。

## アプリごと

| アプリ | 登録 |
|---|---|
| Claude Code | `claude mcp add -s user sympathy-user -- "$HOME/.local/bin/sympathy" mcp --user` |
| Codex | `codex mcp add sympathy-user -- "$HOME/.local/bin/sympathy" mcp --user` |
| agy | `agy mcp add sympathy-user -- "$HOME/.local/bin/sympathy" mcp --user` |
| OpenCode | `opencode mcp add --global sympathy-user -- "$HOME/.local/bin/sympathy" mcp --user`（`--global` が無いと、いまのフォルダの `opencode.json` に書く） |
| pi | `pi mcp add sympathy-user -- "$HOME/.local/bin/sympathy" mcp --user` |
| Grok | `grok mcp add sympathy-user -- "$HOME/.local/bin/sympathy" mcp --user` |
| omp | `~/.omp/agent/mcp.json` に下の JSON を足すか、omp の中で `/mcp add` |
| Claude Desktop | `~/Library/Application Support/Claude/claude_desktop_config.json` に下の JSON を足して再起動 |

omp と Claude Desktop の JSON（パスは実際の値に置き換える。`~` は使わない）：

```json
{
  "mcpServers": {
    "sympathy-user": { "command": "/Users/<名前>/.local/bin/sympathy", "args": ["mcp", "--user"] }
  }
}
```

登録後は、アプリの MCP の一覧（`claude mcp list`、`codex mcp list`、`opencode mcp list`、omp の `/mcp list` など）で確かめる。アプリを起こし直すと道具が使える。外すのは、各アプリの `mcp remove sympathy-user`。

送信・公開・管理の道具は、アプリの「毎回確認する」を残すのを勧める。

## 道具

| 道具 | 内容 |
|---|---|
| `list_peers`・`list_workspaces` | 宛先、ワークスペース |
| `send`・`get_reply` | 依頼を送る（45 秒まで待つ。`waitSeconds` 0〜50）。返らなければ id を返し、`get_reply` で 1 回だけ受け取る（送ってから 1 時間） |
| `inbox`・`take_inbox`・`finish_inbox` | 受信箱 |
| `list_artifacts`・`read_artifact`・`publish_artifact`・`edit_artifact` | アーティファクト（公開は `.html`・`.htm` だけ） |
| `artifact_state`・`set_artifact_state`・`artifact_db`・`artifact_errors` | アーティファクトの状態・表・エラー |
| `list_shared_files`・`get_shared_file`・`save_shared_file` | [共有ファイル](shared-files.md)。ローカルのパスは、登録プロジェクトの中だけ |
| `sympathy_command` | CLI をそのまま実行する（専用の道具がない操作。例：ワークスペースの作成、プロジェクトの登録） |
| `sympathy_admin` | `sympathy admin` の操作 |

道具からは呼べないもの：`login`・`claude-token`・`access-token`・`admin key`（鍵の入力）、`daemon`・`service`・`mcp`（常駐）、`deploy`・`access`（配備と設定）。これらは利用者の端末か、シェルで行う。

添付は、いまのフォルダが登録プロジェクトのとき、その中のファイルだけ。
