// 操作（POST）の応答。断られた理由は `error`、移る先があれば `to`
export interface Done {
  readonly ok: true;
  readonly to?: string;
}

export interface Failed {
  readonly error: string;
}
