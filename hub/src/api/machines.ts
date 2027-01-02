// 端末の一覧と、そこで開くモーダルの値。端末の追加と再発行、管理者の鍵の発行の応答は、キーを一度だけ返す
import type { MachineView, Overview, ProjectUsage, ProjectView } from '../hub-types.ts';
import type { Done } from './result.ts';

/** GET /admin/api */
export interface OverviewData {
  readonly overview: Overview;
  /** 端末の接続に、サービストークンも要求しているか */
  readonly access: boolean;
}

/** GET /admin/api/machines/:name */
export interface MachineData {
  readonly machine: MachineView;
  readonly now: number;
}

/** GET /admin/api/projects/:machine/:project */
export interface ProjectData {
  readonly project: ProjectView;
  readonly usage: ProjectUsage;
  readonly now: number;
}

export interface KeyIssued extends Done {
  readonly name: string;
  readonly key: string;
}

export interface AdminKeyIssued extends Done {
  readonly key: string;
}
