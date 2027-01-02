# 開発手順

[AGENTS.md](../AGENTS.md) の規約の具体的な運用。追加の実施許可ではない。

## 環境

- macOS、Node.js 24 以上、pnpm。
- バイナリのビルドは scriptc（開発の依存に含む。リンカと SDK が要る）。
- 実エージェントの確認には、`claude`・`codex`・`agy` と、ACP アダプター（`claude-agent-acp`・`codex-acp`）。

```bash
pnpm install
```

## コマンド

| コマンド | 内容 |
|---|---|
| `pnpm run typecheck` | ハブと常駐の型検査 |
| `pnpm run lint` | biome |
| `pnpm test` | Vitest。ハブは手元の workerd、常駐は偽のハブと偽のエージェント。`real-hub.test.ts` はバイナリをビルドして実物のハブにつなぐ |
| `pnpm run build` | `dist/sympathy` を作る |
| `just install`・`just uninstall` | `~/.local/bin/sympathy` に入れる・外す |
| `just deploy` | ハブを Cloudflare に配備する（下の「配備」） |
| `pnpm run dev:hub` | 手元でハブを起こす（`hub/.dev.vars` に `ADMIN_TOKEN=…` を置く。Git 対象外） |

画面のスクリプトは `hub/build.mjs` が `hub/public/` に作る。`wrangler dev`・`deploy`（リポジトリの根で動かす）とハブのテストが自動で実行する。

## 手元のデモ

```bash
pnpm run demo                      # ハブと端末 2 台（偽のエージェント。利用枠を使わない）
pnpm run demo -- --real            # この Mac の agy と codex を使う（利用枠を使う）
pnpm run demo -- --access          # サービストークン方式（F18）。Access は手元の代役
pnpm run demo -- --team            # 招待した人も使う形（F20）。代役の画面で人を切り替える。--listen と併せると、管理トークンが合言葉
pnpm run demo -- --fast-rotation   # キーの入れ替えの 1 日を 2 秒にする
pnpm run demo -- --listen 100.x.y.z  # Tailscale などのアドレスでも画面を開く
```

画面の URL と管理トークンは、起動すると出る。状態は `/tmp/sympathy-demo`（`--dir` で変更）に残り、`--reset` で消える。止めるのは Ctrl-C（常駐とエージェントも止まる）。保存の形を変えたあとは `--reset` する（配備前なので、移行の仕組みはない）。偽のエージェントは、送った文を `ok: …` で返す。`@say 文`・`@sleep ミリ秒` のような行で、動きを指定できる（`daemon/test/fake-agent.ts`）。

## 手元の通し

```bash
printf 'ADMIN_TOKEN=%s\n' "$(openssl rand -hex 24)" > hub/.dev.vars
pnpm run dev:hub                      # http://127.0.0.1:8787/admin で機械を追加し、キーを控える
pnpm run build
export SYMPATHY_HOME=$(mktemp -d /tmp/sym.XXXX)
printf '%s' "$KEY" | ./dist/sympathy login http://127.0.0.1:8787
./dist/sympathy add /tmp/demo-project --agent agy --name demo
./dist/sympathy daemon &
./dist/sympathy peers
```

別の機械を模すには、機械をもう 1 つ追加し、別の `SYMPATHY_HOME` で常駐をもう 1 つ起こす。終わったら常駐とハブを止め、一時のフォルダを消す。`SYMPATHY_HOME` は短いパスにする（UNIX ソケットのパスは約 100 文字まで）。

## 配備

利用者の依頼があるときだけ行う（[F27](features/daemon.md#f27-ハブの配備)）。Cloudflare の画面で R2 を有効にしておく。

```bash
just deploy          # 初回も更新も。入れた後は sympathy deploy でもよい
just install         # 更新のときは、ハブの後で各 Mac を入れ直し、常駐を起こし直す
```

Linux の確認は、`bubblewrap` と `clang` を入れた特権つきの Node.js 24 のコンテナで、一般の利用者として `pnpm test` を実行する（`bwrap.test.ts` は Linux だけで動く）。

表に列を足すときは、保存するクラスで `ALTER TABLE` も行う（`hub/test/schema.test.ts` が落ちる）。表を足したら、`hub/test/schema-v1.sql` にも足す。

## リリース

利用者の依頼があるときだけ行う（[F29](features/daemon.md#f29-版とリリース)）。

1. `package.json` の `version` と `daemon/src/files.ts` の `VERSION` を上げて、`main` に入れる。
2. `v<版>` のタグを付けて push する。GitHub Actions が検査とテストの後、Release を作る。

```bash
git tag v0.1.0 && git push origin v0.1.0
```

## mikan の Issue 進行

rikai と同じ。`backlog → ready → active → completed`（途中で止まれば `blocked`）。active の実装 Issue は 1 件まで。Issue の作成・読取り・遷移・Report は mikan の MCP で行う。Report に、対象・検証・レビュー・未実施を残す。

| Status | 扱い |
|---|---|
| `backlog` | 候補。着手の許可ではない |
| `ready` | 範囲・前提・SPEC の条件・操作の権限を確認済み |
| `active` | 実装中 |
| `blocked` | 前提不足・検査の失敗・未解決のレビュー |
| `completed` | 検証・レビュー・Report が揃った |

流れ：実装 → 検証（失敗の場合も）→ 見直しと修正 → 検証記録と状態の更新 → Report。独立レビューは、利用者が求めたときだけ行う。GitHub に出した後の変更は、PR と normal merge と `but pull` を使う。
