// 使い方の文（CLI・`sympathy admin`、手元の MCP の道具の説明にも使う）。

import { AGENTS } from '../../shared/protocol.ts';

export const USAGE = `使い方:
  sympathy login <ハブのURL>          端末のキーを標準入力から読んで保存する
  sympathy add <フォルダ> --agent ${AGENTS.join('|')} [--name 名前] [--role 説明] [--write]
                                       （omp は --accept-risk が要る）
  sympathy remove <名前>
  sympathy list
  sympathy deploy [--dir ソースの場所] [--yes]   ハブを Cloudflare に配備する（初回も更新も）
  sympathy access setup --email <管理者のメール> [--only メール,…] [--url ハブのURL] [--dir ソース] [--yes]
                                       画面のログインを Cloudflare Access にする（API トークンが要る）
  sympathy daemon                      常駐する（前面）
  sympathy status
  sympathy peers
  sympathy send <宛先> <本文>|- [--session セッションID] [--wait] [--timeout 秒] [--later] [--file パス]…
                                       （--later は相手を起こさず、受信箱に置く。添付は登録したプロジェクトの中だけ）
  sympathy inbox [--project 名前 | --all]        このフォルダのプロジェクトの受信箱
  sympathy inbox take <ID>             取り出して対応中にする（添付は保存する）
  sympathy inbox done <ID> <結果>|- [--fail] [--file パス]…  結果を返して終える
  sympathy workspaces                  ワークスペース・参加者・セッションを JSON で出す
  sympathy workspace create <名前>
  sympathy workspace update <ワークスペースID> [--name 名前] [--instructions 指示|-]
  sympathy workspace add <ワークスペースID> <宛先>...
  sympathy workspace remove <ワークスペースID> <宛先>...
  sympathy workspace member <ワークスペースID> <宛先> [--role 役割] [--read-only on|off] [--attach on|off]
                                       [--model 値] [--effort 値]
  sympathy session create <ワークスペースID> [--title 題] [--talk on|off]
  sympathy session update <ワークスペースID> <セッションID> [--title 題] [--talk on|off]
  sympathy artifact list <ワークスペースID>
  sympathy artifact publish <ワークスペースID> <HTMLファイル> [--name 名前] [--id アーティファクトID]
  sympathy artifact get <アーティファクトID>          最新の版の HTML を出す
  sympathy artifact state <アーティファクトID>        共有状態を JSON で出す
  sympathy artifact errors <アーティファクトID>       開いた画面で起きたエラーを出す
  sympathy artifact set <アーティファクトID> <項目> [JSONの値]    値を省くと消す
  sympathy artifact db <アーティファクトID> <JSONの要求>    表の操作（{"op":"list","collection":"tasks"} など）
  sympathy shared list <ワークスペースID>             共有ファイルを JSON で出す
  sympathy shared get <ワークスペースID> <名前> [--out パス]    最新の版を保存する（上書きしない）
  sympathy shared put <ワークスペースID> <ファイル> [--name 名前] [--base 版]
                                       共有ファイルに保存する（--base を省くと新しく作る）
  sympathy log [-n 件数]
  sympathy --version, -v               版を出す
  sympathy admin …                     管理画面と同じ操作（管理者の鍵が要る。sympathy admin で一覧）
  sympathy mcp --user                  手元の対話エージェント向けの MCP サーバー（権限は CLI と同じ）
  sympathy access-token                Cloudflare Access のサービストークンを標準入力から読んで保存する（空で削除）
  sympathy claude-token                claude setup-token のトークンを標準入力から読んで保存する（空で削除）
  sympathy doctor                      必要なものがそろっているかを調べる
  sympathy service install|uninstall|restart [--force]
                                       ログイン時の自動起動を登録・解除・起こし直し（--force は処理中でも行う）
  sympathy service status|plist        自動起動の状態・登録する内容
  sympathy update [--check] [--version v0.1.2] [--no-restart]
                                       最新の版に入れ替えて、暇なら常駐を起こし直す`;

export const ADMIN_USAGE = `使い方（管理画面の「端末」で発行した、管理者の鍵が要ります）:
  sympathy admin key                   鍵を標準入力から読んで保存する（空で削除）
  sympathy admin status                端末・プロジェクト・接続の記録
  sympathy admin machine add <名前>    端末を足して、端末のキーを出す
  sympathy admin machine set <名前> [--rotate-days N] [--manage on|off] [--reach on|off]
  sympathy admin machine rekey|revoke <名前>
  sympathy admin workspaces
  sympathy admin workspace create|update|add|remove|member …   （sympathy workspace と同じ指定）
  sympathy admin workspace delete <ID>
  sympathy admin session create|update …                        （sympathy session と同じ指定）
  sympathy admin session delete <ワークスペースID> <セッションID>
  sympathy admin session send <ワークスペースID> <セッションID> <本文>|- --to 宛先[,宛先] [--later]
  sympathy admin session stop <ワークスペースID> <セッションID> <依頼ID>
  sympathy admin session models <ワークスペースID> <セッションID> <宛先> [--model 値] [--effort 値]
  sympathy admin messages [--workspace ID] [--session ID]
  sympathy admin message show|delete <ID>
  sympathy admin files [--workspace ID] [--session ID]
  sympathy admin file delete <ID>
  sympathy admin people                メンバー・招待・ワークスペース
  sympathy admin invite <ワークスペースID>...   招待リンクを作る
  sympathy admin approve|reject <招待ID>
  sympathy admin person set <メール> --workspaces ID[,ID]
  sympathy admin person remove <メール>
  sympathy admin shared <ワークスペースID>
  sympathy admin shared delete <ワークスペースID> <名前>
  sympathy admin artifacts <ワークスペースID>
  sympathy admin artifact allow <ID> <版>   その版に外部との通信を許可する
  sympathy admin artifact deny <ID>         許可を取り消す
  sympathy admin artifact delete <ID>`;
