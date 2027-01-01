// ハブと常駐の間のフレーム・型・上限と、境界の検査。意味は docs/protocol.md。
// 依存を持たない（Workers と scriptc の両方で読む）。

export const SUBPROTOCOL = 'sympathy.v1';
export const KEY_PREFIX = 'key.';
export const CLI_PROJECT = '@cli';
/** 持ち主がハブの画面から送るときの送り主（指示への返信の宛先にもなる） */
export const OWNER = '@owner';
export const PING = 'ping';
export const PONG = 'pong';

export const CLOSE_REPLACED = 4000;
export const CLOSE_REVOKED = 4001;
export const CLOSE_BAD_FRAME = 4002;

export const LIMITS = {
  /** 本文の UTF-8 のバイト数 */
  body: 16 * 1024,
  /** 1 フレームの文字数。上限の本文と履歴が全部 `\u00XX`（6 倍）になっても入る大きさ */
  frame: 256 * 1024,
  /** 依頼に添えるセッションの履歴の件数と、本文の合計のバイト数 */
  historyItems: 20,
  history: 8 * 1024,
  /** 画面からの 1 回の指示の宛先の数 */
  recipients: 16,
  hop: 8,
  /** 1 つの連鎖の依頼の数 */
  chain: 20,
  /** ワークスペースの指示と、端末ごとの役割の文字数 */
  instructions: 2000,
  /** キーの入れ替えの間隔（日）の上限。0 は自動で入れ替えない */
  rotateDays: 365,
  /** モデルと思考の深さの、選択肢の数と文字数 */
  choices: 500,
  choice: 200,
  /** 1 つの宛先の未完了の数 */
  pending: 100,
  /** エージェントに知らせる、会話の相手の数 */
  talk: 50,
  projects: 50,
  active: 500,
  /** 状態の失敗の理由の文字数 */
  statusError: 300,
  /** プロジェクトの役割の説明の文字数 */
  description: 200,
  /** 1 ファイルのバイト数（Workers の無料プランの本文の上限より小さく） */
  file: 90 * 1024 * 1024,
  /** 1 通に添える数 */
  files: 5,
  /** 保管の合計のバイト数（R2 の無料枠 10GB より小さく） */
  storage: 8_000_000_000,
  /** 保管の日数 */
  fileDays: 30,
  /** 共有ファイル（F31）：ワークスペースあたりの数と、残す版の数 */
  sharedFiles: 200,
  sharedVersions: 20,
  /** 共有アーティファクト（F21）：HTML 1 版の大きさ・残す版の数・ワークスペースあたりの数 */
  artifact: 1_000_000,
  artifactVersions: 100,
  artifacts: 200,
  /** 全部の版の合計。ハブの保存（全員で 1 つ）を埋めさせない */
  artifactStorage: 500_000_000,
  /** アーティファクトの表（F22）：件数・1 件の大きさ */
  records: 10_000,
  record: 64_000,
  /** 1 回の一覧で返す記録の合計（文字数） */
  listed: 2_000_000,
  /** 1 つの宛先の受信箱の未完了（ふつうの依頼の上限とは別） */
  held: 50,
  /** 開いた画面から集めるエラーの数（版ごと） */
  artifactErrors: 20,
  /** 画面のエラー 1 件の文字数 */
  artifactErrorText: 500,
  /** アプリからの要求（表の操作） */
  appRequest: 256_000,
  /** 共有状態：項目の名前と値の大きさ・項目の数・合計 */
  stateKey: 100,
  stateValue: 64_000,
  stateKeys: 500,
  stateTotal: 256_000,
  /** ファイル名の UTF-8 のバイト数 */
  fileName: 200,
} as const;

export const AGENTS = ['claude', 'codex', 'agy', 'omp', 'opencode', 'pi', 'grok'] as const;
export type AgentKind = (typeof AGENTS)[number];
export type Access = 'read' | 'write';

/** 処理中の作業の種類（画面の表示用。本文・コマンド・パスは含めない） */
export const ACTIVITIES = ['think', 'read', 'search', 'edit', 'execute', 'fetch', 'tool', 'answer'] as const;
export type Activity = (typeof ACTIVITIES)[number];

/** 端末とプロジェクトの名前の形（正規表現の本体）。画面の経路の許可と、入力欄の pattern も、ここから作る */
export const NAME_PATTERN = '[a-z0-9][a-z0-9_-]{0,31}';
const NAME = new RegExp(`^${NAME_PATTERN}$`);
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const VERSION = /^[0-9A-Za-z.+-]{1,32}$/;

/** 機械・プロジェクトの名前 */
export const isName = (v: unknown): v is string => typeof v === 'string' && NAME.test(v);
export const isAgentKind = (v: unknown): v is AgentKind => (AGENTS as readonly unknown[]).includes(v);

export interface Address {
  readonly machine: string;
  /** プロジェクト名か `@cli` */
  readonly project: string;
}

export function parseAddress(v: unknown): Address | null {
  if (typeof v !== 'string') return null;
  const at = v.indexOf('/');
  if (at < 0) return null;
  const machine = v.slice(0, at);
  const project = v.slice(at + 1);
  return isName(machine) && (project === CLI_PROJECT || isName(project)) ? { machine, project } : null;
}

export const utf8Length = (text: string): number => new TextEncoder().encode(text).length;

/** 添えたファイル。実体は HTTP で受け渡す（docs/protocol.md） */
export interface FileRef {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  /** MIME の種類（ハブが拡張子から決める） */
  readonly type: string;
  /** 共有ファイル（F31）の版。共有ファイルでない添付にはない */
  readonly version?: number;
}

/** 区切り・制御文字・先頭の `.` を持たない名前。そのまま保存先のファイル名にできる */
export const isFileName = (v: unknown): v is string =>
  typeof v === 'string' &&
  v !== '' &&
  !v.startsWith('.') &&
  !/[/\\\p{Cc}]/u.test(v) &&
  utf8Length(v) <= LIMITS.fileName;

export interface ProjectInfo {
  readonly name: string;
  readonly agent: AgentKind;
  readonly access: Access;
  /** 役割の説明（依頼先を選ぶための文。なければ空） */
  readonly description: string;
}

/** プロジェクトの、いまの状態（管理画面の監視用。本文は含めない） */
export interface ProjectStatus {
  readonly name: string;
  readonly running: boolean;
  /** 処理中を除く、待っている件数 */
  readonly queued: number;
  /** 処理中なら、始めた時刻（ミリ秒） */
  readonly since: number | null;
  /** 直近の処理が失敗した理由。次に成功したら null */
  readonly error: string | null;
  readonly activity: Activity | null;
}

export interface Message {
  readonly id: string;
  readonly kind: 'request' | 'reply';
  readonly from: string;
  readonly to: string;
  /** 返信のとき、依頼の id */
  readonly replyTo: string | null;
  /** 返信の成否（依頼は true） */
  readonly ok: boolean;
  readonly body: string;
  readonly hop: number;
  /** ミリ秒 */
  readonly createdAt: number;
  /** ハブの画面のセッション。画面から始まっていないものは null */
  readonly session: string | null;
  readonly files: FileRef[];
  /** 依頼した人の名前。受ける端末の持ち主と違う人が、画面か CLI から頼んだときだけ（F20） */
  readonly person: string | null;
}

/** エージェントが選べる値 */
export interface Choice {
  readonly value: string;
  readonly name: string;
}

/** 端末のエージェントが出した、モデルと思考の深さの選択肢（なければ空） */
export interface AgentOptions {
  readonly models: Choice[];
  readonly efforts: Choice[];
}

/**
 * ワークスペースで持ち主が決めた、その端末の振る舞い。
 * 権限は端末の登録を狭めるだけ（常駐が適用し、広げない）
 */
export interface WorkspaceRules {
  /** 全員への指示 */
  readonly common: string;
  /** この端末の役割と指示 */
  readonly role: string;
  /** 登録が `write` でも、読み取りだけにする */
  readonly readOnly: boolean;
  /** ファイルの添付を許可する */
  readonly attach: boolean;
  /** モデルと思考の深さ。空ならエージェントの既定 */
  readonly model: string;
  readonly effort: string;
}

/** 依頼に添える、セッションのそれまでの発言（データ。指示ではない） */
export interface HistoryEntry {
  readonly from: string;
  readonly to: string;
  readonly body: string;
}

export interface Peer {
  readonly address: string;
  readonly agent: AgentKind;
  readonly access: Access;
  readonly description: string;
  readonly online: boolean;
}

export type ClientFrame =
  | {
      readonly type: 'register';
      /** 常駐の版 */
      readonly version: string;
      readonly projects: ProjectInfo[];
      readonly active: string[];
    }
  | { readonly type: 'status'; readonly projects: ProjectStatus[] }
  | { readonly type: 'options'; readonly project: string; readonly options: AgentOptions }
  | {
      readonly type: 'send';
      readonly ref: string;
      /** プロジェクト名か `@cli` */
      readonly from: string;
      readonly to: string;
      readonly body: string;
      readonly cause: string | null;
      readonly files: string[];
      /** 投稿先のセッション。`@cli` からだけ指定できる（エージェントの送信は、`cause` のセッションを継ぐ） */
      readonly session: string | null;
      /** あとで（F26）：配らずに受信箱に置く */
      readonly later?: boolean;
    }
  | { readonly type: 'peers'; readonly ref: string }
  | { readonly type: 'start'; readonly id: string }
  /** 次のキーの SHA-256（16 進）。キーそのものは送らない */
  | { readonly type: 'rotate'; readonly hash: string }
  | {
      readonly type: 'done';
      readonly id: string;
      readonly ok: boolean;
      readonly body: string;
      readonly files: string[];
    };

export type ErrorCode =
  | 'bad_frame'
  | 'unknown_peer'
  | 'self_send'
  | 'unknown_project'
  | 'bad_cause'
  | 'hop_limit'
  | 'chain_limit'
  | 'busy'
  | 'too_large'
  | 'unknown_file'
  | 'not_allowed';

export type ServerFrame =
  /** `rotateDays` は、持ち主が決めた、この端末のキーを入れ替える間隔（日。0 は入れ替えない） */
  | { readonly type: 'welcome'; readonly machine: string; readonly rotateDays: number }
  /** 接続中に、持ち主が間隔を変えた */
  | { readonly type: 'policy'; readonly rotateDays: number }
  /**
   * `also` は、同じ指示を同時に送ったほかの宛先（画面からの指示だけ）。
   * `talk` は、このセッションで話しかけてよい相手。許可がなければ空、セッションでなければ null。
   * `rules` は、ワークスペースの振る舞いの設定（セッションでなければ null）
   */
  | {
      readonly type: 'deliver';
      readonly message: Message;
      readonly history: HistoryEntry[];
      readonly also: string[];
      readonly talk: string[] | null;
      readonly rules: WorkspaceRules | null;
    }
  | { readonly type: 'sent'; readonly ref: string; readonly id: string }
  | { readonly type: 'peers'; readonly ref: string; readonly peers: Peer[] }
  | { readonly type: 'done-ok'; readonly id: string }
  /** 次のキーを受け付けた。そのキーでつなぎ直すと、いまのキーは無効になる */
  | { readonly type: 'rotated' }
  /** 配達済みの依頼の取り消し（削除・送り主の失効） */
  | { readonly type: 'cancel'; readonly id: string }
  | { readonly type: 'error'; readonly ref: string | null; readonly code: ErrorCode; readonly message: string };

type Fields = Readonly<Record<string, unknown>>;

function fields(text: string): Fields | null {
  if (text.length > LIMITS.frame) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  return isFields(value) ? value : null;
}

const isFields = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);
const isDescription = (v: unknown): v is string => typeof v === 'string' && v.length <= LIMITS.description;
const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);

/** 添えるファイルの ID の並び */
function parseFileIds(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > LIMITS.files) return null;
  const ids: string[] = [];
  for (const item of v as readonly unknown[]) {
    if (!isId(item)) return null;
    ids.push(item);
  }
  return ids;
}

function parseFileRefs(v: unknown): FileRef[] | null {
  if (!Array.isArray(v) || v.length > LIMITS.files) return null;
  const files: FileRef[] = [];
  for (const item of v as readonly unknown[]) {
    if (!isFields(item)) return null;
    const { id, name, size, type, version } = item;
    if (!isId(id) || !isFileName(name) || typeof size !== 'number' || typeof type !== 'string') return null;
    if (version !== undefined && !(typeof version === 'number' && Number.isInteger(version) && version > 0))
      return null;
    files.push({ id, name, size, type, ...(version === undefined ? {} : { version }) });
  }
  return files;
}

function parseProject(v: unknown): ProjectInfo | null {
  if (!isFields(v)) return null;
  const { name, agent, access, description } = v;
  if (!isName(name) || !isAgentKind(agent) || (access !== 'read' && access !== 'write')) return null;
  if (!isDescription(description)) return null;
  return { name, agent, access, description };
}

function parseStatus(v: unknown): ProjectStatus | null {
  if (!isFields(v)) return null;
  const { name, running, queued, since, error } = v;
  const activity = v.activity === null ? null : ACTIVITIES.find((a) => a === v.activity);
  if (activity === undefined) return null;
  if (!isName(name) || typeof running !== 'boolean') return null;
  if (typeof queued !== 'number' || !Number.isInteger(queued) || queued < 0) return null;
  if (since !== null && typeof since !== 'number') return null;
  if (error !== null && (typeof error !== 'string' || error.length > LIMITS.statusError)) return null;
  return { name, running, queued, since, error, activity };
}

const isChoice = (v: unknown): v is string => typeof v === 'string' && v.length <= LIMITS.choice;

function parseChoices(v: unknown): Choice[] | null {
  if (!Array.isArray(v) || v.length > LIMITS.choices) return null;
  const choices: Choice[] = [];
  for (const item of v as readonly unknown[]) {
    if (!isFields(item)) return null;
    const { value, name } = item;
    if (!isChoice(value) || value === '' || !isChoice(name)) return null;
    choices.push({ value, name });
  }
  return choices;
}

export const isRotateDays = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= LIMITS.rotateDays;

const isKeyHash = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

/** 常駐からのフレーム（ハブの境界）。形が違えば null。本文の大きさは、ハブが `too_large` で断る */
export function parseClientFrame(text: string): ClientFrame | null {
  const f = fields(text);
  if (f === null) return null;
  if (f.type === 'register') {
    if (!Array.isArray(f.projects) || f.projects.length > LIMITS.projects) return null;
    if (!Array.isArray(f.active) || f.active.length > LIMITS.active) return null;
    const projects: ProjectInfo[] = [];
    const names = new Set<string>();
    for (const item of f.projects as readonly unknown[]) {
      const project = parseProject(item);
      if (project === null || names.has(project.name)) return null;
      names.add(project.name);
      projects.push(project);
    }
    const active: string[] = [];
    for (const item of f.active as readonly unknown[]) {
      if (!isId(item)) return null;
      active.push(item);
    }
    const { version } = f;
    if (typeof version !== 'string' || !VERSION.test(version)) return null;
    return { type: 'register', version, projects, active };
  }
  if (f.type === 'status') {
    if (!Array.isArray(f.projects) || f.projects.length > LIMITS.projects) return null;
    const projects: ProjectStatus[] = [];
    for (const item of f.projects as readonly unknown[]) {
      const status = parseStatus(item);
      if (status === null) return null;
      projects.push(status);
    }
    return { type: 'status', projects };
  }
  if (f.type === 'options') {
    const { project, options } = f;
    if (!isName(project) || !isFields(options)) return null;
    const models = parseChoices(options.models);
    const efforts = parseChoices(options.efforts);
    return models === null || efforts === null ? null : { type: 'options', project, options: { models, efforts } };
  }
  if (f.type === 'send') {
    const { ref, from, to, body, cause } = f;
    if (!isId(ref) || typeof to !== 'string' || typeof body !== 'string') return null;
    if (typeof from !== 'string' || (from !== CLI_PROJECT && !isName(from))) return null;
    if (cause !== null && !isId(cause)) return null;
    const files = parseFileIds(f.files);
    const session = f.session ?? null;
    if (files === null || (session !== null && !isId(session))) return null;
    return { type: 'send', ref, from, to, body, cause, files, session, ...(f.later === true ? { later: true } : {}) };
  }
  if (f.type === 'peers') return isId(f.ref) ? { type: 'peers', ref: f.ref } : null;
  if (f.type === 'rotate') return isKeyHash(f.hash) ? { type: 'rotate', hash: f.hash } : null;
  if (f.type === 'start') return isId(f.id) ? { type: 'start', id: f.id } : null;
  if (f.type === 'done') {
    const { id, ok, body } = f;
    if (!isId(id) || typeof ok !== 'boolean' || typeof body !== 'string') return null;
    const files = parseFileIds(f.files);
    if (files === null) return null;
    return { type: 'done', id, ok, body, files };
  }
  return null;
}

function parseMessage(v: unknown): Message | null {
  if (!isFields(v)) return null;
  const { id, kind, from, to, replyTo, ok, body, hop, createdAt, session, person = null } = v;
  if (person !== null && (typeof person !== 'string' || person.length > LIMITS.description)) return null;
  if (!isId(id) || (kind !== 'request' && kind !== 'reply')) return null;
  if (!isParty(from) || !isParty(to)) return null;
  if (replyTo !== null && !isId(replyTo)) return null;
  if (typeof ok !== 'boolean' || typeof body !== 'string') return null;
  if (typeof hop !== 'number' || typeof createdAt !== 'number') return null;
  if (session !== null && !isId(session)) return null;
  const files = parseFileRefs(v.files);
  if (files === null) return null;
  return { id, kind, from, to, replyTo, ok, body, hop, createdAt, session, files, person };
}

function parseRecipients(v: unknown, max: number): string[] | null {
  if (!Array.isArray(v) || v.length > max) return null;
  const addresses: string[] = [];
  for (const item of v as readonly unknown[]) {
    if (typeof item !== 'string' || parseAddress(item) === null) return null;
    addresses.push(item);
  }
  return addresses;
}

/** 送り主・宛先になれるもの：端末の宛先か、持ち主 */
const isParty = (v: unknown): v is string => typeof v === 'string' && (v === OWNER || parseAddress(v) !== null);

function parseHistory(v: unknown): HistoryEntry[] | null {
  if (!Array.isArray(v) || v.length > LIMITS.historyItems) return null;
  const history: HistoryEntry[] = [];
  for (const item of v as readonly unknown[]) {
    if (!isFields(item)) return null;
    const { from, to, body } = item;
    if (!isParty(from) || !isParty(to) || typeof body !== 'string') return null;
    history.push({ from, to, body });
  }
  return history;
}

const isInstructions = (v: unknown): v is string => typeof v === 'string' && v.length <= LIMITS.instructions;

function parseRules(v: unknown): WorkspaceRules | null {
  if (!isFields(v)) return null;
  const { common, role, readOnly, attach, model, effort } = v;
  if (!isInstructions(common) || !isInstructions(role) || !isChoice(model) || !isChoice(effort)) return null;
  if (typeof readOnly !== 'boolean' || typeof attach !== 'boolean') return null;
  return { common, role, readOnly, attach, model, effort };
}

function parsePeer(v: unknown): Peer | null {
  if (!isFields(v)) return null;
  const { address, agent, access, description, online } = v;
  if (typeof address !== 'string' || parseAddress(address) === null || !isAgentKind(agent)) return null;
  if ((access !== 'read' && access !== 'write') || typeof online !== 'boolean') return null;
  if (!isDescription(description)) return null;
  return { address, agent, access, description, online };
}

/** ハブからのフレーム（常駐の境界）。形が違えば null */
export function parseServerFrame(text: string): ServerFrame | null {
  const f = fields(text);
  if (f === null) return null;
  if (f.type === 'welcome') {
    const { machine, rotateDays } = f;
    return isName(machine) && isRotateDays(rotateDays) ? { type: 'welcome', machine, rotateDays } : null;
  }
  if (f.type === 'policy') return isRotateDays(f.rotateDays) ? { type: 'policy', rotateDays: f.rotateDays } : null;
  if (f.type === 'deliver') {
    const message = parseMessage(f.message);
    const history = parseHistory(f.history);
    const also = parseRecipients(f.also, LIMITS.recipients - 1);
    const talk = f.talk === null ? null : parseRecipients(f.talk, LIMITS.talk);
    const rules = f.rules === null ? null : parseRules(f.rules);
    if (message === null || history === null || also === null || (talk === null && f.talk !== null)) return null;
    if (rules === null && f.rules !== null) return null;
    return { type: 'deliver', message, history, also, talk, rules };
  }
  if (f.type === 'sent') return isId(f.ref) && isId(f.id) ? { type: 'sent', ref: f.ref, id: f.id } : null;
  if (f.type === 'peers') {
    if (!isId(f.ref) || !Array.isArray(f.peers)) return null;
    const peers: Peer[] = [];
    for (const item of f.peers as readonly unknown[]) {
      const peer = parsePeer(item);
      if (peer === null) return null;
      peers.push(peer);
    }
    return { type: 'peers', ref: f.ref, peers };
  }
  if (f.type === 'done-ok') return isId(f.id) ? { type: 'done-ok', id: f.id } : null;
  if (f.type === 'rotated') return { type: 'rotated' };
  if (f.type === 'cancel') return isId(f.id) ? { type: 'cancel', id: f.id } : null;
  if (f.type === 'error') {
    const { ref, code, message } = f;
    if (ref !== null && !isId(ref)) return null;
    if (typeof code !== 'string' || typeof message !== 'string') return null;
    return { type: 'error', ref, code: code as ErrorCode, message };
  }
  return null;
}
