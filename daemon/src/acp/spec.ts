// エージェントにかける OS の制限の指定（Seatbelt と bubblewrap で同じ）。

import type { Access } from '../../../shared/protocol.ts';

export interface SandboxSpec {
  /** プロジェクトの実パス */
  readonly root: string;
  readonly access: Access;
  /** 利用者のホーム */
  readonly userHome: string;
  /** SYMPATHY_HOME の実パス */
  readonly privateDir: string;
  /** 読めるが書けない場所（絶対の実パス。SYMPATHY_HOME の下でもよい）：このプロジェクトの受け取ったファイルなど */
  readonly readable: readonly string[];
  /** SYMPATHY_HOME の下で、読み書きできる場所（絶対の実パス）：利用者の置き場から移した、このエージェントの DB・常駐 */
  readonly writable: readonly string[];
  /** エージェント自身の書く場所（ホームから）。開けるのは記録・認証だけで、利用者のエージェントが従うものは含めない */
  readonly stateDirs: readonly string[];
  /** 自分の書くファイル（ホームから。同じ頭の一時ファイルも） */
  readonly stateFiles: readonly string[];
  /** 自分の書く絶対の場所の頭 */
  readonly statePrefixes: readonly string[];
}

/** 規則の文字に入れられる場所か。Seatbelt の `#"…"` の中の引用符は逃がせない */
export const sandboxable = (p: string): boolean => !/["\p{Cc}]/u.test(p);
