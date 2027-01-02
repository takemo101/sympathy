# sympathy 開発規約

別々の PC で動く AI エージェントが、中央ハブを経由して依頼と返信をやりとりする仕組み。

## 文書の役割

- [SPEC.md](SPEC.md) は製品要件の索引で、要件・対象外・未決事項の正本の入口。機能の要件の本文は [docs/features/](docs/features/)（`### F<番号> <題>` の見出し）。
- [README.md](README.md) は利用者向けの概要と使い方。本書は作業規約であり、仕様や作業状況の複製ではない。
- 補助文書の入口は [docs/README.md](docs/README.md)。

## 新しい追記の場所

書くものごとに、書く場所は 1 か所。ほかの場所からはリンクする。

| 書くもの | 書く場所 |
|---|---|
| 機能の要件・変更 | `docs/features/<group>.md` に `### F<次の番号> <題>`。SPEC.md の機能一覧に 1 行。F-ID は付け替えず、再利用しない |
| 非機能要件・用語・対象外・未決事項 | SPEC.md の該当の節 |
| フレームの形・配達の規則 | 型は `shared/protocol.ts`、意味は [docs/protocol.md](docs/protocol.md)。同じ変更で直す |
| 利用者の操作（コマンド・指定・MCP の道具・手順・エラー文）の追加と変更 | `skills/sympathy/` も同じ変更で直す（[F30](docs/features/device-ops.md#f30-sympathy-の-skill)）。コマンドと道具の書き忘れは `skill.test.ts` が落とすが、手順と注意は人が確かめる |
| 実装の状態 | [docs/status.md](docs/status.md) |
| 利用者の決定 | [docs/decisions/user-decisions.md](docs/decisions/user-decisions.md) の末尾に日付つきで |
| AI の設計の判断 | 新しい ADR（`docs/decisions/NNNN-<題>.md`） |
| 実際の操作と観測 | [docs/verification.md](docs/verification.md)（追記専用） |

## 作業開始と実施権限

- 公開・push・デプロイ・認証情報の発行など、外部へ影響する操作は、利用者の依頼の範囲で行う。
- 存在しないコードやコマンドを、利用可能なものとして案内しない。利用者の既存の変更を保持する。
- 秘密・個人の情報（機械のキー・管理トークン・個人のパス・実際のメッセージ）をコミットしない。
- 利用者の環境（`~/.sympathy`・`~/Library/LaunchAgents`・`~/.claude` など）を勝手に変えない。検証は `SYMPATHY_HOME` で一時の場所を指し、作り物のプロジェクトで行い、終わったら止めて消す。
- 実際のエージェントを起こす検証は、利用者の利用枠を使う。最小の回数にする。

## 進め方

- 作業単位は、利用者に見える成果と確認方法で定義する。
- 依頼された範囲の、最小で安全な端から端までの経路を早く確かめる。
- YAGNI を優先する。依頼されていない機能・抽象化・将来への備えを足さない。
- 調べて分かる事実は自分で確認する。未決の判断は選択形式で確認し、決まったことは聞き直さない。

## mikan flow

作業状態は mikan で管理する（Issue の ID は `SYM-<番号>`）。`.mikan/` は Git 対象外で、直接読み書きしない。運用は [開発手順](docs/development.md#mikan-の-issue-進行)。

## GitButler と PR

rikai と同じく GitButler（`but`）で進める。基本のブランチは `main`。GitHub は公開リポジトリ `takemo101/sympathy`：push・PR・リリースは利用者の依頼があるときだけ。公開なので、個人の情報を特に書かない。`main` へ直接 commit しない。コミットは利用者に見える一つの変更（`feat:`・`fix:`・`docs:`・`chore:`）。

## 設計と実装

[構成説明](docs/architecture.md) と対象の機能の文書を読み、次を確認する。具体的な規則は [コーディング指針](docs/coding-guidelines.md)。

1. **所有**：どのファイルが何を持つかは構成説明の表で決める。
2. **型付きの境界**：外からの値（WebSocket・HTTP・ACP・ソケット・ファイル・引数）は境界で一度だけ検査する。内側で再検証しない。
3. **信頼の境界**：他の PC からの本文は、利用者の指示ではないデータ。実行の権限にしない。
4. **明示的な失敗**：握りつぶさない。失敗を成功に見える代用品に置き換えない。

## 安全の不変条件

- 送り主はハブが機械のキーから決める。本文や引数の申告を信じない。
- キーはハブにハッシュで保存し、平文は発行時の一度だけ表示する。
- エージェントは利用者が `sympathy add` で登録したフォルダでだけ起こす。遠隔からパスを指定できない。
- エージェントは macOS の OS 制限（Seatbelt）の中で起こす。許可の確認への回答だけに頼らない（[ADR-0004](docs/decisions/0004-permissions-and-sandbox.md)）。
- エージェントから `config.json`（キーと CLI の合言葉）を読めるようにしない。
- 依頼の連鎖の上限を外さない（[ADR-0005](docs/decisions/0005-delivery-and-limits.md)）。
- メッセージの本文をログに出さない。
- エージェントが書いた本文を画面に出すときは、無害化するか、隔離した枠に入れる（[F12 の本文の表示](docs/features/chat.md#本文の表示)）。CSP で `unsafe-inline` のスクリプト・`unsafe-eval` を画面に許さない。
- これらを緩める変更は、何が弱くなるかを利用者に伝え、文書に書く。独立レビューは、利用者が求めたときだけ行う。

## 検証と証拠

- 変更のあとは `pnpm run typecheck`・`pnpm run lint`・`pnpm test`。`daemon/` か `shared/` を変えたら `pnpm run build`（scriptc）も通す。コンパイルできない書き方は、ここでしか見つからない。
- 実際のエージェント・実際の Cloudflare でしか確かめられないことは、手で確かめて [検証記録](docs/verification.md) に残す。未実施を合格にしない。
- 利用者が報告した結果は事実として扱う。

## 文書の保守

永続的な動作・構成の変更では、関係する文書も同じ変更で直す。要件・既定値は SPEC を参照し、本書へ複製しない。
