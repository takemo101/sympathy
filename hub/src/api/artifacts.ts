// `/admin/api/artifacts…` の応答の型。操作の応答は api/result.ts
import type { Artifact } from '../artifacts.ts';
import type { ArtifactPageData } from '../hub-types.ts';

/** GET /admin/api/artifacts?workspace= */
export interface ArtifactList {
  readonly workspace: string;
  readonly artifacts: Artifact[];
}

/** GET /admin/api/artifacts/:id?v=。`version` は、表示する版（指定がなければ最新） */
export interface ArtifactView extends ArtifactPageData {
  readonly version: number;
}

/** GET /admin/api/artifacts/new?message=&n= ：発言の HTML を保存する画面 */
export interface ArtifactSource {
  readonly message: string;
  readonly n: number;
  /** 本文の題名。なければ空 */
  readonly title: string;
  readonly artifacts: Artifact[];
}
