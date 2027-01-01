# ドキュメント案内

| 文書 | 答えること |
|---|---|
| [README](../README.md) | どんなツールか、どう使うか |
| [設定の手順](setup.md) | 配備・端末の登録・常駐の自動起動・Access・更新・削除・よくあるエラー |
| [SPEC](../SPEC.md) と [features/](features/) | 何を満たすか、何を対象にしないか |
| [開発規約](../AGENTS.md) | どう変更・検証するか、守る不変条件 |
| [開発手順](development.md) | 実行・検証・配備・Issue の進行 |
| [構成説明](architecture.md) | ファイルの責務、状態の所有、信頼の境界 |
| [プロトコル](protocol.md) | 接続・フレーム・配達の規則 |
| [コーディング指針](coding-guidelines.md) | 書き方の規則 |
| [参考にしたもの](references.md) | 何を借り、何を選ばなかったか |
| [リファクタリングの観点](refactoring.md) | 動作を変えない見直し |
| [決定の記録](decisions/README.md) | 利用者の決定と、設計の判断（ADR） |
| [実装の状態](status.md) | 確認済み・未確認 |
| [検証記録](verification.md) | いつ何を観測したか |

文書間で矛盾があれば、SPEC の該当節と利用者の決定を確認し、派生の文書を直す。

読む順：README → SPEC → 関係する features → AGENTS・development → architecture・protocol → ソース。
