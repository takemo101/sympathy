// Hub の RPC が返す形（Worker と管理画面が使う）
import type { Activity, AgentOptions, FileRef, Peer, ProjectStatus } from '../../shared/protocol.ts';
import type { AdminKey } from './admin-keys.ts';
import type { Artifact, ArtifactVersion } from './artifacts.ts';
import type { MemberRules, Membership, ModelChoice, Session, Workspace } from './chat.ts';
import type { StoredFile } from './files.ts';
import type { Invite, Member, Person } from './people.ts';
import type { ConnectionEvent, MachineRow, MessageState, RecentRequest, StoredMessage } from './store-types.ts';

/** 端末の要求が指すワークスペース。エージェントは `session` と `project`、CLI は `workspace` */
export interface ScopeRequest {
  readonly session: string | null;
  readonly project: string | null;
  readonly workspace: string | null;
}

/** 端末の要求を、誰として、どのワークスペースで行うか */
export interface DeviceScope {
  readonly person: Person;
  readonly workspace: string;
  /** 端末の呼び名 */
  readonly by: string;
}

/** メンバーの画面と API が見せる、人と招待 */
export interface PeopleList {
  readonly people: Member[];
  readonly invites: Invite[];
  readonly workspaces: Workspace[];
}

/** `stale` は、接続はあるが応答がない */
export type LinkState = 'online' | 'stale' | 'offline';

export type MachineView = Pick<
  MachineRow,
  'name' | 'createdAt' | 'version' | 'lastSeenAt' | 'reach' | 'keyAt' | 'rotateDays' | 'manage'
> & {
  readonly link: LinkState;
  /** 見ている人の端末か。設定を変えられるのは持ち主だけ */
  readonly mine: boolean;
  readonly ownerName: string;
  /** 接続中なら接続開始、切断なら切断の時刻 */
  readonly changedAt: number | null;
};

/** 端末の CLI に返すワークスペース。指示と役割は、操作を許可した端末にだけ入る */
export interface WorkspaceInfo {
  readonly id: string;
  readonly name: string;
  readonly instructions?: string;
  readonly members: ({ readonly address: string } & Partial<MemberRules>)[];
  readonly sessions: Session[];
}

export interface ProjectUsage {
  readonly workspaces: Membership[];
  readonly recent: RecentRequest[];
}

export type ProjectView = Pick<Peer, 'address' | 'agent' | 'access' | 'description'> & {
  /** 切断した機械の状態は古いので、持たせない */
  readonly status: Omit<ProjectStatus, 'name'> | null;
};

export interface Overview {
  /** 経過時間はハブの時計で数える */
  readonly now: number;
  readonly machines: MachineView[];
  readonly projects: ProjectView[];
  readonly events: ConnectionEvent[];
  /** 全体の件数。管理者にだけ */
  readonly counts: Record<MessageState, number> | null;
  /** 管理者の鍵の一覧。管理者にだけ */
  readonly adminKeys: AdminKey[] | null;
}

/** `unregistered` は、参加者に選んだ後で登録から消えた */
export interface ChatMember {
  readonly address: string;
  readonly link: LinkState | 'unregistered';
  readonly busy: boolean;
  /** 直近の処理が失敗した理由 */
  readonly error: string | null;
  /** 役割の説明（宛先の候補に出す） */
  readonly description: string;
  /** 端末の登録のアクセス。登録がなければ null */
  readonly access: Peer['access'] | null;
  /** このワークスペースでの振る舞い */
  readonly rules: MemberRules;
  /** 見ている人の端末か */
  readonly mine: boolean;
  readonly ownerName: string;
}

/** ファイルと履歴の絞り込み。`session` が null なら、ワークスペース全体 */
export interface Scope {
  readonly workspace: string;
  readonly session: string | null;
}

export interface MachineState {
  readonly name: string;
  readonly link: LinkState;
  readonly busy: boolean;
}

/** どの画面にも出す、移動先と端末の状態 */
export interface Nav {
  readonly workspaces: (Workspace & { readonly sessions: Session[] })[];
  readonly machines: MachineState[];
}

/** 共有ファイル（F31）の最新の版 */
export interface SharedFile {
  readonly name: string;
  readonly version: number;
  readonly fileId: string;
  readonly size: number;
  readonly type: string;
  /** 保存した人か端末の呼び名 */
  readonly by: string;
  readonly updatedAt: number;
}

export interface SharedVersion {
  readonly version: number;
  readonly fileId: string;
  readonly size: number;
  readonly by: string;
  readonly at: number;
}

/** `deleted` は、期限切れか持ち主の削除で実体がない */
export type ShownFile = FileRef & { readonly deleted: boolean };

export type ShownMessage = Omit<StoredMessage, 'files'> & {
  readonly files: ShownFile[];
  /** 見ている人に合わせた、送り主と宛先の呼び方 */
  readonly fromLabel: string;
  readonly toLabel: string;
  /** 見ている人が画面から出した指示 */
  readonly mine: boolean;
  /** 受信箱の依頼（F26） */
  readonly later: boolean;
};

/** 端末が処理している、または待っているもの */
export interface Pending {
  readonly id: string;
  readonly address: string;
  /**
   * `waiting` は順番待ち、`offline` は端末の接続待ち。`interrupted` は処理中に切断した（常駐が生きていれば続き、
   * 起こし直していれば失敗になる）。`silent` は接続があるのに応答がない
   */
  readonly phase: 'running' | 'waiting' | 'offline' | 'interrupted' | 'silent' | 'held' | 'taken';
  readonly activity: Activity | null;
  /** 始めてからの秒数（ハブの時計） */
  readonly seconds: number | null;
}

/** 受信箱の 1 件（端末が読む）。本文と指示は、他の人が書いたデータ */
export interface InboxItem {
  readonly id: string;
  readonly to: string;
  readonly from: string;
  readonly person: string | null;
  readonly state: 'queued' | 'running';
  readonly createdAt: number;
  readonly body: string;
  readonly files: FileRef[];
  readonly session: string | null;
  readonly workspace: string | null;
  readonly instructions: string;
  readonly role: string;
  readonly readOnly: boolean;
}

/** 受信箱の 1 件（画面の一覧） */
export interface InboxRow {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly excerpt: string;
  readonly createdAt: number;
  readonly status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
}

/** 消すと何がなくなるか（確認の画面に出す） */
export interface Impact {
  readonly messages: number;
  readonly open: number;
  readonly files: number;
}

export interface ChatThread {
  readonly session: Session;
  readonly messages: ShownMessage[];
  readonly pending: Pending[];
  /** 宛先ごとの、このセッションでのモデルと思考の深さの上書き */
  readonly models: Record<string, ModelChoice>;
  /** このセッションの発言に添えられて、いま残っているファイル */
  readonly files: StoredFile[];
  /** ワークスペースの共有ファイル */
  readonly shared: SharedFile[];
  /** 表示していない古い発言がある */
  readonly older: boolean;
}

export interface ChatLiveView {
  readonly machines: MachineState[];
  readonly members: ChatMember[];
  readonly thread: ChatThread;
}

export interface ChatView {
  readonly workspaces: Workspace[];
  readonly current: null | {
    readonly workspace: Workspace;
    readonly members: ChatMember[];
    /** 参加者に選べる、登録済みの宛先 */
    readonly registered: Omit<Peer, 'online'>[];
    readonly sessions: Session[];
    readonly thread: ChatThread | null;
    /** 宛先ごとの、モデルと思考の深さの選択肢 */
    readonly options: Record<string, AgentOptions>;
    readonly artifacts: Artifact[];
    /** 開いているセッション（なければワークスペース全体）を消したときの影響 */
    readonly impact: Impact;
  };
}

export interface ArtifactPageData {
  readonly artifact: Artifact;
  readonly versions: ArtifactVersion[];
  /** ワークスペースの参加者の宛先と、セッション */
  readonly members: string[];
  readonly sessions: { readonly id: string; readonly title: string }[];
  /** 送信先の初期値。null なら新しく作る */
  readonly session: string | null;
}
