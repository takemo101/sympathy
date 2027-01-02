// 招待を作った応答。ハブはハッシュしか持たないので、リンクはこの応答でだけ返す（一覧の値は hub-types の PeopleList）
import type { Done } from './result.ts';

export interface InviteCreated extends Done {
  readonly link: string;
}
