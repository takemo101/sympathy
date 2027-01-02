// 端末の追加と再発行、管理者の鍵の発行の応答。キーは、この応答で一度だけ返す
import type { Done } from './result.ts';

export interface KeyIssued extends Done {
  readonly name: string;
  readonly key: string;
}
