# ワークスペースとセッション

ワークスペースは 1 つの開発対象（参加する宛先の集まり）、セッションはその中の話題。画面は `https://<ハブ>/admin/chat`。

**権限**：持ち主が画面の端末の設定で「ワークスペースの操作」を許可した端末だけが作成・変更できる。招待制のハブでは、この端末の持ち主にできることに限る（ワークスペースの作成と全員への指示は管理者の端末だけ。参加者の追加と役割は自分の端末の分だけ）。

```bash
sympathy workspaces                                        # ID・参加者・セッションを JSON で出す
ID=$(sympathy workspace create "新しい仕事")
sympathy workspace add "$ID" mac-mini/video studio-mac/game
sympathy workspace remove "$ID" studio-mac/game
sympathy workspace update "$ID" --name "新しい名前" --instructions "全員への指示"   # 長い指示は --instructions - で標準入力
sympathy workspace member "$ID" mac-mini/video --role "映像担当" --read-only off --attach on --model <値> --effort <値>
SESSION=$(sympathy session create "$ID" --title "PV の制作" --talk on)
sympathy session update "$ID" "$SESSION" --title "PV の制作 2" --talk off
sympathy send mac-mini/video "絵コンテを作ってほしい" --session "$SESSION" --wait
```

- 作る前に `workspaces` で同じものがないか確かめる。
- `--talk on`（端末どうしの会話）：参加者が回答の中の `@<機械>/<プロジェクト>` や `send` で互いに依頼できる。利用者が望むときだけ。深さ 8・1 つの連鎖の依頼 20 件で止まる。
- `--read-only`・`--attach`・指示・役割は、端末の登録を**狭めるだけ**。`read` の登録を `write` にはできない。
- `--model`・`--effort` は、その端末のエージェントが出した値を使う（画面の「エージェント設定」で選べる）。空にすると既定に戻る。
- 端末の CLI では削除できない（画面か [admin.md](admin.md)）。

画面でできること：複数の宛先（本文の `@` でも指定）、ファイルの添付と履歴、処理中のものを「止める」、受信箱の確認と取り消し。
