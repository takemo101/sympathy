// ハブの保管（SQLite）の行を、コードで扱う形。読み書きは store-*.ts
import {
  type Address,
  type FileRef,
  type Message,
  OWNER,
  type Peer,
  type ProjectInfo,
  type ProjectStatus,
} from '../../shared/protocol.ts';

export type MessageState = 'queued' | 'running' | 'done';

export interface StoredMessage {
  readonly id: string;
  readonly kind: Message['kind'];
  readonly from: Address;
  readonly to: Address;
  readonly replyTo: string | null;
  readonly ok: boolean;
  readonly body: string;
  readonly hop: number;
  /** 連鎖の先頭の依頼の id */
  readonly root: string;
  readonly state: MessageState;
  readonly createdAt: number;
  readonly session: string | null;
  /** 依頼のとき、送り主が処理していたメッセージの id（持ち主の指示と CLI は null） */
  readonly cause: string | null;
  /** 添えた時点の控え。実体が消えても、名前は残す */
  readonly files: FileRef[];
  /** 画面から指示した人（`ADMIN` は空文字）。画面以外の発言も空 */
  readonly person: string;
}

/** 受信箱の 1 件。`reply` は返信（取り消しを含む）があるとき */
export interface HeldMessage extends StoredMessage {
  readonly reply: { readonly ok: boolean; readonly body: string } | null;
}

/** 一覧には本文と添付を載せない（100 件ぶんを読まない） */
export type MessageSummary = Omit<Message, 'body' | 'files' | 'person'> & { readonly state: MessageState };

/** 宛先への依頼の 1 件（本文は冒頭だけ）。`ok` は返信の結果で、返信がなければ null */
export interface RecentRequest {
  readonly id: string;
  readonly from: string;
  readonly excerpt: string;
  readonly state: MessageState;
  readonly ok: boolean | null;
  readonly createdAt: number;
}

export interface MachineRow {
  readonly name: string;
  readonly createdAt: number;
  /** 常駐の版。一度も register していなければ null */
  readonly version: string | null;
  readonly connectedAt: number | null;
  readonly disconnectedAt: number | null;
  /** 切断した時点の最終応答 */
  readonly lastSeenAt: number | null;
  /** セッションの外で、他の端末へ依頼してよいか */
  readonly reach: boolean;
  /** いまのキーになった時刻 */
  readonly keyAt: number;
  /** キーを入れ替える間隔（日）。0 は自動で入れ替えない */
  readonly rotateDays: number;
  /** この端末から、ワークスペースとセッションを作り、設定を変えてよいか */
  readonly manage: boolean;
  /** 持ち主。管理者は空文字 */
  readonly owner: string;
}

export type ProjectRow = ProjectInfo & ProjectStatus & { readonly machine: string };

export type ConnectionKind = 'connected' | 'disconnected' | 'replaced' | 'revoked' | 'rotated' | 'rekeyed';

export interface ConnectionEvent {
  readonly machine: string;
  readonly kind: ConnectionKind;
  readonly at: number;
}

export type LoginResult = 'ok' | 'denied' | 'blocked';

/** 持ち主は機械を持たない。空の名前は機械に使えないので、端末の宛先と重ならない */
export const OWNER_ADDRESS: Address = { machine: '', project: OWNER };

export const formatAddress = (a: Address): string => (a.project === OWNER ? OWNER : `${a.machine}/${a.project}`);

/** その機械名は画面（`@owner`）のものか */
export const isScreen = (machine: string): boolean => machine === OWNER_ADDRESS.machine;

export const projectAddress = (p: Pick<ProjectRow, 'machine' | 'name'>): string =>
  formatAddress({ machine: p.machine, project: p.name });

/** 宛先の一覧に出す分（接続の状態は、呼び出し元が足す） */
export const peerOf = (p: ProjectRow): Omit<Peer, 'online'> => ({
  address: projectAddress(p),
  agent: p.agent,
  access: p.access,
  description: p.description,
});

export const toWire = (m: StoredMessage, person: string | null): Message => ({
  id: m.id,
  kind: m.kind,
  from: formatAddress(m.from),
  to: formatAddress(m.to),
  replyTo: m.replyTo,
  ok: m.ok,
  body: m.body,
  hop: m.hop,
  createdAt: m.createdAt,
  session: m.session,
  files: m.files,
  person,
});
