// GET /admin/api/nav：どの画面にも出す、移動先と端末の状態と、見ている人
import type { Nav } from '../hub-types.ts';

export interface Viewer {
  readonly admin: boolean;
  /** 招待した人も使うハブ */
  readonly team: boolean;
  readonly email: string | null;
}

export interface NavData {
  readonly nav: Nav;
  readonly viewer: Viewer;
}
