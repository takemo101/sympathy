// 常駐プログラム：ハブとの配達、プロジェクトごとの 1 件ずつの処理、CLI と `sympathy mcp` への応え。
// 配達の規則は docs/protocol.md。待ち・処理中・done-ok 待ちはメモリだけ（消えたら、ハブの状態から立て直す）。

import { createHash, randomBytes } from 'node:crypto';
import { realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  type Activity,
  type AgentKind,
  type AgentOptions,
  CLI_PROJECT,
  type ClientFrame,
  type HistoryEntry,
  LIMITS,
  type Message,
  type ProjectInfo,
  type ProjectStatus,
  parseAddress,
  type ServerFrame,
  utf8Length,
  type WorkspaceRules,
} from '../../shared/protocol.ts';
import { AcpClosed, AcpRemote, killAllAgents } from './acp/connection.ts';
import type { ModelOptions } from './acp/options.ts';
import { PROFILES } from './acp/profiles.ts';
import {
  AgentProblem,
  type AgentSession,
  AUTH_REQUIRED,
  openSession,
  ResumeFailed,
  type SessionSpec,
} from './acp/session.ts';
import { checkAttachment, inboxDir, pruneInbox, type Received, readAttachment, receiveFiles } from './attachments.ts';
import { type Config, loadConfig, type Project, saveConfig } from './config.ts';
import { applyEdits } from './edits.ts';
import { ensureHome, selfCommand, socketPath, VERSION } from './files.ts';
import { connectHub, type HubClient, hubJson, uploadFile } from './hub.ts';
import { IpcError, type IpcRequest, serveIpc } from './ipc.ts';
import { field, messageOf, textField } from './json.ts';
import { promptFor } from './prompt.ts';
import {
  conversationKey,
  forgetSession,
  readStarted,
  record,
  savedSession,
  saveSession,
  writeStarted,
} from './store.ts';

const TURN_LIMIT_MS = 30 * 60 * 1000;
const IDLE_MS = 10 * 60 * 1000;
/** 中止を頼んでから、応えないエージェントを閉じるまで */
const CANCEL_GRACE_MS = 5000;
const ACTIVITY_MS = 2000;
/** キーの入れ替えの間隔は日で数え、1 日に 1 回は確かめる */
const DAY_MS = 24 * 60 * 60 * 1000;
const HUB_ANSWER_MS = 30_000;
const PRUNE_MS = 60 * 60 * 1000;
const CUT_NOTE = '\n…（16KB を超えた分は切りました）';

/** 失敗の理由。summary は状態とログに出すので本文を含めない。detail は返信の本文 */
interface Failure {
  readonly summary: string;
  readonly detail: string;
}

interface Outcome {
  readonly failure: Failure | null;
  readonly text: string;
  /** 回答に添えるファイルの ID */
  readonly files: string[];
}

/** 処理中の 1 件 */
interface Turn {
  readonly message: Message;
  /** エージェントを起こしたフォルダ。ファイルはこの中だけ添えられる */
  readonly root: string;
  /** 回答に添えるファイルの ID */
  readonly files: string[];
  /** 預けている途中の数 */
  pending: number;
  /** ファイルを添えてよいか */
  readonly attach: boolean;
}

interface Catalog {
  readonly options: AgentOptions;
  readonly defaults: { readonly model: string; readonly effort: string };
}

/** 配られて待っているもの。履歴は依頼を渡すときに添える */
interface Delivery {
  readonly message: Message;
  readonly history: readonly HistoryEntry[];
  /** 同じ指示を同時に受けた、ほかの宛先 */
  readonly also: readonly string[];
  /** 話しかけてよい相手（F15） */
  readonly talk: readonly string[] | null;
  /** ワークスペースの振る舞いの設定（F16） */
  readonly rules: WorkspaceRules | null;
}

interface Slot {
  readonly name: string;
  queue: Delivery[];
  current: Message | null;
  turn: Turn | null;
  since: number | null;
  /** 処理中の作業の種類 */
  activity: Activity | null;
  /** 直近の失敗の理由（次に成功したら null） */
  error: string | null;
  session: AgentSession | null;
  /** session が開いている会話の鍵（違うセッションのものは、起こし直して処理する） */
  conversation: string;
  /** session を起こしたときの登録（変わったら作り直す） */
  made: Project | null;
  /** session に指定したモデルと思考の深さ（変わったら作り直す） */
  chosen: string;
  /** いまの session の `sympathy mcp` に渡した合言葉 */
  token: string;
  /** 処理中のものを中止する */
  abort: ((why: Failure) => void) | null;
  idle: NodeJS.Timeout | undefined;
}

interface Asked {
  readonly resolve: (frame: ServerFrame) => void;
  readonly reject: (e: IpcError) => void;
  /** 返信を待つ send */
  readonly waitMs: number;
}

interface Waiting {
  reply: Message | null;
}

const failure = (summary: string): Failure => ({ summary, detail: summary });

/** 返信の本文を上限に収める（文字の途中で切らない） */
export function clip(text: string): string {
  if (utf8Length(text) <= LIMITS.body) return text;
  const bytes = new TextEncoder().encode(text);
  let end = LIMITS.body - utf8Length(CUT_NOTE);
  while (((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return `${new TextDecoder().decode(bytes.slice(0, end))}${CUT_NOTE}`;
}

export async function runDaemon(): Promise<void> {
  const home = ensureHome();
  const socket = socketPath(home);
  /** テストは 1 日を短くする */
  const dayMs = Number(process.env.SYMPATHY_DAY_MS) || DAY_MS;
  /** 持ち主がハブで決めた、キーを入れ替える間隔（ミリ秒。0 は自動で入れ替えない） */
  let rotateMs = 0;
  let config: Config = loadConfig(home);
  if (config.hub === null || config.key === null) throw new Error('先に sympathy login <ハブのURL> をしてください');

  const slots = new Map<string, Slot>();
  /** 待ちと処理中のメッセージ */
  const held = new Set<string>();
  /** done-ok を待っている done */
  const unacked = new Map<string, ClientFrame>();
  /** 始めたメッセージ（ディスクにも残す） */
  const started = readStarted(home);
  const asked = new Map<string, Asked>();
  const waits = new Map<string, Waiting>();
  let client: HubClient | null = null;
  let welcomed = false;
  let machine = '';
  let lastStatus = '';

  const sendHub = (frame: ClientFrame): boolean => client?.send(frame) === true;

  const projectOf = (name: string): Project | null => config.projects.find((p) => p.name === name) ?? null;

  const slotOf = (name: string): Slot => {
    const found = slots.get(name);
    if (found !== undefined) return found;
    const slot: Slot = {
      name,
      queue: [],
      current: null,
      turn: null,
      since: null,
      activity: null,
      error: null,
      session: null,
      conversation: '',
      made: null,
      chosen: '',
      token: '',
      abort: null,
      idle: undefined,
    };
    slots.set(name, slot);
    return slot;
  };

  /** 状態が変わったら知らせる（管理画面の監視用） */
  const report = (): void => {
    if (!welcomed) return;
    const projects: ProjectStatus[] = config.projects.map((p) => {
      const slot = slots.get(p.name);
      return {
        name: p.name,
        running: slot !== undefined && slot.current !== null,
        queued: slot?.queue.length ?? 0,
        since: slot?.since ?? null,
        error: slot?.error ?? null,
        activity: slot?.activity ?? null,
      };
    });
    const text = JSON.stringify(projects);
    if (text !== lastStatus && sendHub({ type: 'status', projects })) lastStatus = text;
  };

  /** 作業の種類は細かく変わるので、間を空けてまとめて知らせる */
  let activityTimer: NodeJS.Timeout | undefined;
  const noteActivity = (slot: Slot, activity: Activity): void => {
    if (slot.current === null || slot.activity === activity) return;
    slot.activity = activity;
    if (activityTimer === undefined) {
      activityTimer = setTimeout(() => {
        activityTimer = undefined;
        report();
      }, ACTIVITY_MS);
    }
  };

  const register = (): void => {
    const projects: ProjectInfo[] = config.projects.map((p) => ({
      name: p.name,
      agent: p.agent,
      access: p.access,
      description: p.description,
    }));
    // 上限を超えても、処理中と done-ok 待ちは必ず入れる（落とすと、ハブが失敗にする）
    const running: string[] = [];
    const queued: string[] = [];
    for (const slot of slots.values()) {
      if (slot.current !== null) running.push(slot.current.id);
      for (const { message } of slot.queue) queued.push(message.id);
    }
    const active = [...running, ...unacked.keys(), ...queued].slice(0, LIMITS.active);
    sendHub({ type: 'register', version: VERSION, projects, active });
  };

  const finish = (message: Message, ok: boolean, body: string, files: string[]): void => {
    held.delete(message.id);
    const frame: ClientFrame = { type: 'done', id: message.id, ok, body, files };
    unacked.set(message.id, frame);
    record(home, { event: 'done', id: message.id, kind: message.kind, from: message.from, to: message.to, ok });
    sendHub(frame);
  };

  const forgetStarted = (id: string): void => {
    if (!started.delete(id)) return;
    try {
      writeStarted(home, started);
    } catch (e) {
      // 残っても、同じものが配り直されなければ使われない
      console.error(`始めた記録を消せません：${messageOf(e)}`);
    }
  };

  /** done の本文。依頼への回答と、セッションに残す返信への回答だけ送る（docs/protocol.md 規則12） */
  const doneBody = (message: Message, said: string): string =>
    message.kind === 'request' || message.session !== null ? clip(said) : '';

  /** 始める前に終わらせる（登録が無いなど） */
  const refuse = (message: Message, why: string): void => finish(message, false, doneBody(message, why), []);

  const closeSession = (slot: Slot): void => {
    clearTimeout(slot.idle);
    slot.session?.close();
    slot.session = null;
    slot.made = null;
    slot.token = '';
  };

  const sameProject = (a: Project, b: Project): boolean =>
    a.agent === b.agent && a.access === b.access && a.path === b.path;

  /** エージェントごとの選択肢と、新しい会話の既定値（起動のたびに取り直す） */
  const catalog = new Map<AgentKind, Catalog>();
  const probing = new Set<AgentKind>();

  const sendOptions = (project: Project): void => {
    const known = catalog.get(project.agent);
    if (known !== undefined) sendHub({ type: 'options', project: project.name, options: known.options });
  };

  const learn = (agent: AgentKind, found: ModelOptions, fresh: boolean): void => {
    const old = catalog.get(agent);
    const options = { models: found.model?.choices ?? [], efforts: found.effort?.choices ?? [] };
    const defaults = fresh
      ? { model: found.model?.current ?? '', effort: found.effort?.current ?? '' }
      : (old?.defaults ?? { model: '', effort: '' });
    const changed = old === undefined || JSON.stringify(old.options) !== JSON.stringify(options);
    catalog.set(agent, { options, defaults });
    if (changed && welcomed) for (const project of config.projects) if (project.agent === agent) sendOptions(project);
  };

  /** 登録したフォルダで、制限をかけてエージェントを起こす */
  const launch = (
    project: Project,
    options: Pick<SessionSpec, 'model' | 'effort' | 'previous' | 'onSession' | 'onActivity'>,
    token: string,
  ): AgentSession => {
    let real = '';
    try {
      real = realpathSync(project.path);
    } catch {
      // 下で断る
    }
    // 登録のあとでリンクに差し替えられたフォルダでは起こさない
    if (real !== project.path)
      throw new AgentProblem('登録したフォルダがないか、置き換わっています。sympathy add で登録し直してください');
    const profile = PROFILES.find((p) => p.id === project.agent);
    if (profile === undefined) throw new AgentProblem(`知らないエージェントです：${project.agent}`);
    const self = selfCommand();
    return openSession({
      profile,
      project: project.name,
      root: project.path,
      access: project.access,
      privateDir: home,
      inbox: inboxDir(home, project.name),
      mcp: {
        command: self[0] ?? '',
        args: [...self.slice(1), 'mcp'],
        env: [
          { name: 'SYMPATHY_SOCKET', value: socket },
          { name: 'SYMPATHY_TOKEN', value: token },
        ],
      },
      claudeToken: config.claudeToken,
      defaults: catalog.get(project.agent)?.defaults ?? { model: '', effort: '' },
      onOptions: (found, fresh) => learn(project.agent, found, fresh),
      ...options,
    });
  };

  /** 画面で選べるように、まだ分からないエージェントの選択肢を調べる（会話を開くだけで、モデルは呼ばない） */
  const probe = async (): Promise<void> => {
    if (process.env.SYMPATHY_NO_PROBE === '1') return;
    for (const registered of config.projects) {
      const { agent } = registered;
      if (catalog.has(agent) || probing.has(agent)) continue;
      probing.add(agent);
      let session: AgentSession | null = null;
      try {
        session = launch(
          { ...registered, access: 'read' },
          { model: '', effort: '', previous: null, onSession: () => {}, onActivity: () => {} },
          randomBytes(32).toString('hex'),
        );
        await session.opened();
      } catch (e) {
        console.error(`${agent} のモデルの選択肢を調べられません：${messageOf(e)}`);
      } finally {
        session?.close();
        probing.delete(agent);
      }
    }
  };

  const sessionFor = (
    slot: Slot,
    project: Project,
    key: string,
    wanted: { readonly model: string; readonly effort: string },
  ): AgentSession => {
    const chosen = `${wanted.model}\n${wanted.effort}`;
    if (
      slot.session?.alive &&
      slot.conversation === key &&
      slot.made !== null &&
      sameProject(slot.made, project) &&
      slot.chosen === chosen
    )
      return slot.session;
    closeSession(slot);
    const token = randomBytes(32).toString('hex');
    const session = launch(
      project,
      {
        model: wanted.model,
        effort: wanted.effort,
        previous: savedSession(home, key, project),
        onSession: (id) => saveSession(home, key, project, id),
        onActivity: (activity) => noteActivity(slot, activity),
      },
      token,
    );
    slot.session = session;
    slot.conversation = key;
    slot.made = project;
    slot.chosen = chosen;
    slot.token = token;
    return session;
  };

  const describe = (e: unknown, project: Project): Failure => {
    if (e instanceof AgentProblem) return failure(e.message);
    const profile = PROFILES.find((p) => p.id === project.agent);
    const label = profile?.label ?? project.agent;
    // 制限の中の claude は、期限の切れた OAuth トークンを Keychain に保存できない
    const said = e instanceof AcpRemote ? e.message : e instanceof AcpClosed ? e.detail : '';
    if (
      project.agent === 'claude' &&
      ((e instanceof AcpRemote && e.code === AUTH_REQUIRED) || /OAuth|Keychain/i.test(said))
    )
      return failure(
        `${label} の認証ができません。claude setup-token を実行し、出たトークンを sympathy claude-token に渡してください`,
      );
    if (e instanceof AcpRemote) {
      if (e.code === AUTH_REQUIRED) return failure(`${label} のログインが要ります（${profile?.login ?? ''}）`);
      const summary = `${label} がエラーを返しました（code ${String(e.code)}）`;
      return { summary, detail: `${summary}：${e.message}` };
    }
    if (e instanceof AcpClosed) {
      const summary = `${label}：${e.message}`;
      return { summary, detail: e.detail === '' ? summary : `${summary}\n${e.detail}` };
    }
    console.error(`内部エラー：${messageOf(e)}`);
    return { summary: '内部エラー', detail: `内部エラー：${messageOf(e)}` };
  };

  const run = async (slot: Slot, { message, history, also, talk, rules }: Delivery): Promise<Outcome> => {
    const registered = projectOf(slot.name);
    if (registered === null) return { failure: failure('このプロジェクトは登録から消えました'), text: '', files: [] };
    // ワークスペースの設定は、登録を狭めるだけ
    const project: Project = rules?.readOnly === true ? { ...registered, access: 'read' } : registered;
    // start がハブに届かないまま常駐が止まると配り直されるので、実行の前に残す。残せなければ実行しない
    try {
      started.add(message.id);
      writeStarted(home, started);
    } catch (e) {
      console.error(`始めた記録を書けません：${messageOf(e)}`);
      return { failure: failure('始めた記録を書けないので、実行しませんでした'), text: '', files: [] };
    }
    const turn: Turn = { message, root: project.path, files: [], pending: 0, attach: rules?.attach !== false };
    slot.turn = turn;
    let aborted: Failure | null = null;
    let grace: NodeJS.Timeout | undefined;
    slot.abort = (why) => {
      if (aborted !== null) return;
      aborted = why;
      const session = slot.session;
      if (session === null) return;
      session.cancel();
      grace = setTimeout(() => session.close(), CANCEL_GRACE_MS);
    };
    const limit = setTimeout(() => slot.abort?.(failure('30 分を超えたので中止しました')), TURN_LIMIT_MS);
    try {
      const readsByCommand = PROFILES.find((p) => p.id === project.agent)?.readsByCommand === true;
      let received: Received[] = [];
      if (message.files.length > 0) {
        received = await receiveFiles(config.hub ?? '', config.key ?? '', config.access, home, project.name, message);
        const lost = received.filter((file) => file.path === null).length;
        if (lost > 0) console.error(`${slot.name}：${message.id} のファイル ${String(lost)} 個を取り寄せられません`);
        // 取り寄せている間に中止されたものは、渡さない
        if (aborted !== null) return { failure: aborted, text: '', files: [] };
      }
      const text = promptFor(message, history, also, talk, rules, project.access, readsByCommand, received);
      const key = conversationKey(project.name, message.session);
      const wanted = { model: rules?.model ?? '', effort: rules?.effort ?? '' };
      if (wanted.model !== '' || wanted.effort !== '')
        console.log(
          `${slot.name}：モデル ${wanted.model || '既定'}・思考の深さ ${wanted.effort || '既定'} で処理します`,
        );
      const result = await sessionFor(slot, project, key, wanted)
        .prompt(text)
        .catch((e: unknown) => {
          if (!(e instanceof ResumeFailed) || aborted !== null) throw e;
          // 本文は渡っていないので、新しい会話で 1 回だけやり直せる
          forgetSession(home, key);
          closeSession(slot);
          return sessionFor(slot, project, key, wanted).prompt(text);
        });
      const stopped: Failure | null =
        aborted ??
        (result.stopReason === 'refusal'
          ? failure('エージェントが依頼を断りました')
          : result.stopReason === 'max_tokens' || result.stopReason === 'max_turn_requests'
            ? failure('エージェントが上限に達して途中で止まりました')
            : result.stopReason !== 'cancelled' &&
                (result.text !== '' || message.kind === 'reply' || turn.files.length > 0)
              ? null
              : result.rejected.length === 0
                ? failure(
                    result.stopReason === 'cancelled'
                      ? 'エージェントが途中で止まりました'
                      : 'エージェントが何も回答せずに終わりました',
                  )
                : // agy は、拒否されると end_turn のまま、何も言わずに終わることがある
                  failure(
                    `許していない操作（${result.rejected.join('・')}）を拒否したので、エージェントがターンを打ち切りました`,
                  ));
      if (aborted !== null) closeSession(slot);
      return { failure: stopped, text: result.text, files: turn.files };
    } catch (e) {
      closeSession(slot);
      return { failure: aborted ?? describe(e, project), text: '', files: turn.files };
    } finally {
      clearTimeout(limit);
      clearTimeout(grace);
      slot.abort = null;
      slot.turn = null;
    }
  };

  /** 1 つのプロジェクトの待ちを、順に 1 件ずつ（処理中でないときだけ呼ぶ） */
  const pump = async (slot: Slot): Promise<void> => {
    for (let next = slot.queue.shift(); next !== undefined; next = slot.queue.shift()) {
      const { message } = next;
      clearTimeout(slot.idle);
      slot.current = message;
      slot.since = Date.now();
      sendHub({ type: 'start', id: message.id });
      report();
      const outcome = await run(slot, next);
      slot.current = null;
      slot.since = null;
      slot.activity = null;
      // 取り消されたものは、done を返さない（直近の失敗にも数えない）
      if (!held.has(message.id)) {
        report();
        continue;
      }
      const why = outcome.failure;
      slot.error = why === null ? null : why.summary.slice(0, LIMITS.statusError);
      if (why !== null) console.error(`${slot.name}：${message.id} は失敗しました：${why.summary}`);
      else console.log(`${slot.name}：${message.id} を処理しました`);
      const said = why === null ? outcome.text : [why.detail, outcome.text].join('\n\n').trim();
      finish(message, why === null, doneBody(message, said), outcome.files);
      report();
    }
    slot.idle = setTimeout(() => closeSession(slot), IDLE_MS);
  };

  const deliver = ({ message, history, also, talk, rules }: Delivery): void => {
    if (held.has(message.id) || unacked.has(message.id)) return;
    const name = parseAddress(message.to)?.project ?? '';
    const forCli = name === CLI_PROJECT;
    record(home, {
      event: 'recv',
      id: message.id,
      kind: message.kind,
      from: message.from,
      to: message.to,
      ok: message.ok,
      ...(forCli && message.kind === 'reply'
        ? { body: message.body, files: message.files.map((file) => file.name) }
        : {}),
    });
    if (started.has(message.id)) {
      refuse(message, '処理中に常駐プログラムが止まりました。二度実行しないよう、やり直しません');
      return;
    }
    if (forCli) {
      if (message.kind === 'reply') {
        const waiting = waits.get(message.replyTo ?? '');
        if (waiting !== undefined) waiting.reply = message;
        finish(message, true, '', []);
      } else refuse(message, 'CLI は依頼を受けられません。プロジェクトに送ってください');
      return;
    }
    if (projectOf(name) === null) {
      refuse(message, 'このプロジェクトは登録されていません');
      return;
    }
    const slot = slotOf(name);
    held.add(message.id);
    slot.queue.push({ message, history, also, talk, rules });
    console.log(`${name}：${message.id} を受け取りました（${message.from} から）`);
    if (slot.current === null) void pump(slot);
    else report();
  };

  /** ハブの取り消し：待ちは捨て、処理中は中止する。知らない ID は無視（docs/protocol.md 規則10） */
  const cancel = (id: string): void => {
    unacked.delete(id);
    forgetStarted(id);
    if (!held.delete(id)) return;
    for (const slot of slots.values()) {
      if (slot.current?.id === id) slot.abort?.(failure('取り消されました'));
      else slot.queue = slot.queue.filter((item) => item.message.id !== id);
    }
    console.log(`${id} は取り消されました`);
    report();
  };

  const onFrame = (frame: ServerFrame): void => {
    if (frame.type === 'welcome') {
      welcomed = true;
      machine = frame.machine;
      lastStatus = '';
      report();
      // register のたびに、ハブは選択肢を忘れる
      for (const project of config.projects) sendOptions(project);
      void probe();
      welcomedWithKey();
      schedule(frame.rotateDays);
    } else if (frame.type === 'policy') schedule(frame.rotateDays);
    else if (frame.type === 'rotated') {
      // 次のキーでつなぎ直すと、ハブは前のキーを無効にする
      client?.stop();
      welcomed = false;
      connect();
    } else if (frame.type === 'deliver') deliver(frame);
    else if (frame.type === 'done-ok') {
      unacked.delete(frame.id);
      forgetStarted(frame.id);
    } else if (frame.type === 'cancel') cancel(frame.id);
    else if (frame.type === 'sent' || frame.type === 'peers') {
      const waiter = asked.get(frame.ref);
      if (waiter === undefined) return;
      asked.delete(frame.ref);
      // 返信の受け口は、返信が届きうる前（この場）で作る
      if (frame.type === 'sent' && waiter.waitMs > 0) {
        const id = frame.id;
        waits.set(id, { reply: null });
        setTimeout(() => waits.delete(id), waiter.waitMs).unref();
      }
      waiter.resolve(frame);
    } else {
      const waiter = frame.ref === null ? undefined : asked.get(frame.ref);
      if (waiter === undefined) {
        console.error(`ハブが断りました：${frame.code} ${frame.message}`);
        return;
      }
      asked.delete(frame.ref ?? '');
      waiter.reject(new IpcError(409, `${frame.message}（${frame.code}）`));
    }
  };

  /** ハブに要求して、`ref` の合う応えを待つ */
  const ask = (ref: string, frame: ClientFrame, waitMs: number): Promise<ServerFrame> => {
    if (!welcomed || !sendHub(frame))
      return Promise.reject(new IpcError(503, 'ハブに接続していません。sympathy status で確かめてください'));
    const { promise, resolve, reject } = Promise.withResolvers<ServerFrame>();
    const timer = setTimeout(() => {
      if (asked.delete(ref)) reject(new IpcError(504, 'ハブが応えません（送れたかは分かりません）'));
    }, HUB_ANSWER_MS);
    asked.set(ref, {
      resolve: (answer) => {
        clearTimeout(timer);
        resolve(answer);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
      waitMs,
    });
    return promise;
  };

  const peers = async (): Promise<unknown> => {
    const ref = randomBytes(12).toString('hex');
    const answer = await ask(ref, { type: 'peers', ref }, 0);
    return { peers: answer.type === 'peers' ? answer.peers : [] };
  };

  /** プロジェクトのファイルをハブに預けて、ID を返す。どれか 1 つでも添えられなければ、何も預けない */
  const upload = async (project: string, root: string, paths: readonly string[]): Promise<string[]> => {
    const found = paths.map((path) => checkAttachment(root, path));
    const ids: string[] = [];
    for (const { file, name } of found) {
      const bytes = await readAttachment(root, home, file);
      try {
        ids.push(await uploadFile(config.hub ?? '', config.key ?? '', config.access, project, name, bytes));
      } catch (e) {
        throw new IpcError(502, `ファイルをハブに預けられません（${name}）：${messageOf(e)}`);
      }
    }
    return ids;
  };

  /** send の `files`：無いか、パスの並び */
  const filePaths = (value: unknown): string[] => {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw new IpcError(400, 'files はパスの並びにしてください');
    const paths: string[] = [];
    for (const item of value as readonly unknown[]) {
      if (typeof item !== 'string' || item === '') throw new IpcError(400, 'files はパスの並びにしてください');
      paths.push(item);
    }
    if (paths.length > LIMITS.files) throw new IpcError(400, `添えるファイルは ${String(LIMITS.files)} 個までです`);
    return paths;
  };

  /** CLI と手元の MCP の添付。エージェントの添付と同じ規則：登録したプロジェクトの中のファイルだけ */
  const attachFrom = (body: Record<string, unknown>): (() => Promise<string[]>) | null => {
    const paths = filePaths(body.files);
    if (paths.length === 0) return null;
    const project = config.projects.find((p) => p.name === textField(body, 'project'));
    if (project === undefined) {
      throw new IpcError(400, 'ファイルを添えられるのは、登録したプロジェクトのフォルダの中からだけです');
    }
    return () => upload(project.name, project.path, paths);
  };

  const sendMessage = async (
    from: string,
    call: IpcRequest,
    cause: string | null,
    waitMs: number,
    attach: (() => Promise<string[]>) | null,
    session: string | null = null,
  ): Promise<unknown> => {
    const to = textField(call.body, 'to');
    const body = textField(call.body, 'body');
    if (parseAddress(to) === null) throw new IpcError(400, `宛先は <端末>/<プロジェクト> の形にしてください：${to}`);
    if (body === '') throw new IpcError(400, '本文が空です');
    if (utf8Length(body) > LIMITS.body) throw new IpcError(413, '本文は 16KB までです（too_large）');
    // 宛先・本文で断るものは、ファイルを預ける前に断る
    const files = attach === null ? [] : await attach();
    const ref = randomBytes(12).toString('hex');
    const later = call.body.later === true;
    const answer = await ask(ref, { type: 'send', ref, from, to, body, cause, files, session, later }, waitMs);
    const id = answer.type === 'sent' ? answer.id : '';
    record(home, { event: 'send', id, kind: 'request', from: `${machine}/${from}`, to, ok: true });
    return { id };
  };

  const reload = (): void => {
    const next = loadConfig(home);
    if (next.hub === null || next.key === null) throw new IpcError(409, '設定にハブとキーがありません');
    const reconnect =
      next.hub !== config.hub ||
      next.key !== config.key ||
      next.access?.id !== config.access?.id ||
      next.access?.secret !== config.access?.secret;
    if (next.claudeToken !== config.claudeToken) {
      // トークンは起こすときに渡すので、claude は起こし直す（処理中のものは、次から）
      for (const slot of slots.values()) {
        if (slot.made?.agent !== 'claude') continue;
        if (slot.current === null) closeSession(slot);
        else slot.made = null;
      }
    }
    for (const slot of [...slots.values()]) {
      const project = next.projects.find((p) => p.name === slot.name);
      if (project === undefined) {
        for (const { message } of slot.queue) refuse(message, 'このプロジェクトは登録から消えました');
        slot.queue = [];
        slot.error = null;
      }
      const before = projectOf(slot.name);
      if (project !== undefined && before !== null && sameProject(before, project)) continue;
      // 許した範囲の違うエージェントを、動かし続けない
      slot.abort?.(failure('登録が変わったので中止しました'));
      if (slot.current === null) closeSession(slot);
    }
    config = next;
    lastStatus = '';
    if (reconnect) {
      client?.stop();
      connect();
    } else {
      register();
      report();
    }
  };

  const asCli = async (call: IpcRequest): Promise<unknown> => {
    const route = `${call.method} ${call.path}`;
    if (route === 'GET /status')
      return {
        connected: welcomed,
        machine,
        hub: config.hub,
        projects: config.projects.map((p) => {
          const slot = slots.get(p.name);
          return {
            name: p.name,
            agent: p.agent,
            access: p.access,
            running: slot?.current?.id ?? null,
            queued: slot?.queue.length ?? 0,
            error: slot?.error ?? null,
          };
        }),
      };
    if (route === 'POST /reload') {
      reload();
      return {};
    }
    if (route === 'GET /peers') return peers();
    if (route === 'POST /send') {
      const waitMs = call.body.waitMs;
      const wait = typeof waitMs === 'number' && waitMs > 0 ? waitMs : 0;
      // 投稿先のセッションを指定できるのは、この端末の CLI だけ
      return sendMessage(CLI_PROJECT, call, null, wait, attachFrom(call.body), textField(call.body, 'session') || null);
    }
    // 受信箱の結果に添えるファイル（F26）
    if (route === 'POST /upload') {
      const attach = attachFrom(call.body);
      return { files: attach === null ? [] : await attach() };
    }
    if (route === 'POST /reply') {
      const id = textField(call.body, 'id');
      const waiting = waits.get(id);
      if (waiting === undefined) throw new IpcError(404, '返信の受け口がありません。sympathy log で確かめてください');
      const reply = waiting.reply;
      if (reply === null) return { reply: null };
      waits.delete(id);
      return { reply: { from: reply.from, ok: reply.ok, body: reply.body } };
    }
    throw new IpcError(404, `知らない要求です：${route}`);
  };

  /** 処理中のメッセージの回答に、ファイルを 1 つ添える */
  const assertAttachable = (turn: Turn): void => {
    if (!turn.attach) throw new IpcError(403, 'このワークスペースでは、ファイルの添付が許可されていません');
  };

  const attachToReply = async (slot: Slot, turn: Turn, call: IpcRequest): Promise<unknown> => {
    assertAttachable(turn);
    const path = textField(call.body, 'path');
    if (path === '') throw new IpcError(400, 'path がありません');
    if (turn.message.kind === 'reply' && turn.message.session === null)
      throw new IpcError(
        409,
        'この回答はどこにも送られないので、添えられません。渡すなら send の files を使ってください',
      );
    if (turn.files.length + turn.pending >= LIMITS.files)
      throw new IpcError(409, `添えるファイルは ${String(LIMITS.files)} 個までです`);
    turn.pending += 1;
    try {
      const ids = await upload(slot.name, turn.root, [path]);
      // 預けている間に回答を送り終えた・取り消されたものには、添えられない
      if (slot.turn !== turn) throw new IpcError(409, '回答はもう送り終えたので、添えられませんでした');
      for (const id of ids) turn.files.push(id);
    } finally {
      turn.pending -= 1;
    }
    return {};
  };

  /** 共有アーティファクト（F21）。セッションと送り主は、ここで決める（道具の引数は信じない） */
  const artifactCall = async (slot: Slot, turn: Turn, call: IpcRequest, action: string): Promise<unknown> => {
    const session = turn.message.session;
    if (session === null) throw new IpcError(409, 'アーティファクトは、ワークスペースのセッションの中でだけ使えます');
    const project = slot.name;
    const context = `session=${encodeURIComponent(session)}&project=${encodeURIComponent(project)}`;
    const api = async (method: string, path: string, body: Record<string, unknown> | null): Promise<unknown> => {
      try {
        return await hubJson(config.hub ?? '', config.key ?? '', config.access, method, path, body);
      } catch (e) {
        throw new IpcError(502, messageOf(e));
      }
    };
    if (action === 'list') return api('GET', `/v1/artifacts?${context}`, null);
    const id = textField(call.body, 'id');
    if (action === 'publish') {
      assertAttachable(turn);
      const { file } = checkAttachment(turn.root, textField(call.body, 'path'));
      const bytes = await readAttachment(turn.root, home, file);
      if (bytes.length > LIMITS.artifact) throw new IpcError(413, 'HTML は 1MB までです');
      const html = Buffer.from(bytes).toString('utf8');
      return api('POST', '/v1/artifacts', { session, project, id, name: textField(call.body, 'name'), html });
    }
    if (id === '') throw new IpcError(400, 'id がありません');
    const path = `/v1/artifacts/${encodeURIComponent(id)}`;
    if (action === 'read') return api('GET', `${path}?${context}`, null);
    if (action === 'errors') return api('GET', `${path}/errors?${context}`, null);
    if (action === 'edit') {
      assertAttachable(turn);
      const source = await api('GET', `${path}?${context}`, null);
      let html: string;
      try {
        html = applyEdits(textField(source, 'html'), field(call.body, 'edits'));
      } catch (e) {
        throw new IpcError(400, messageOf(e));
      }
      const version = field(source, 'version');
      return api('POST', '/v1/artifacts', { session, project, id, name: '', html, base: version });
    }
    if (action === 'state') return api('GET', `${path}/state?${context}`, null);
    if (action === 'db')
      return api('POST', `${path}/db`, { session, project, request: textField(call.body, 'request') });
    if (action !== 'set') throw new IpcError(404, `知らない要求です：${action}`);
    const value = field(call.body, 'value');
    return api('POST', `${path}/state`, {
      session,
      project,
      key: textField(call.body, 'key'),
      value: typeof value === 'string' ? value : null,
    });
  };

  /** `sympathy mcp` の要求。送り主と cause は、ここで決める（道具の引数は信じない） */
  const asAgent = async (slot: Slot, call: IpcRequest): Promise<unknown> => {
    const turn = slot.turn;
    if (turn === null) throw new IpcError(409, '道具は、依頼や返信を処理しているときだけ使えます');
    const route = `${call.method} ${call.path}`;
    if (route === 'GET /agent/peers') return peers();
    if (route === 'POST /agent/send') {
      const paths = filePaths(call.body.files);
      if (paths.length > 0) assertAttachable(turn);
      const attach = (): Promise<string[]> => upload(slot.name, turn.root, paths);
      return sendMessage(slot.name, call, turn.message.id, 0, attach);
    }
    if (route === 'POST /agent/attach') return attachToReply(slot, turn, call);
    const artifact = /^POST \/agent\/artifacts\/([a-z]+)$/.exec(route)?.[1];
    if (artifact !== undefined) return artifactCall(slot, turn, call, artifact);
    throw new IpcError(404, `知らない要求です：${route}`);
  };

  const handle = async (call: IpcRequest): Promise<unknown> => {
    if (call.token !== '') {
      if (call.token === config.token) return asCli(call);
      for (const slot of slots.values()) if (slot.token === call.token) return asAgent(slot, call);
    }
    throw new IpcError(401, '合言葉が違います');
  };

  // 前の常駐が写し取りの途中で止まると残る
  rmSync(join(home, 'outbox'), { recursive: true, force: true });
  const prune = (): void => {
    try {
      pruneInbox(home, Date.now());
    } catch (e) {
      console.error(`古い受け取りを消せません：${messageOf(e)}`);
    }
  };

  const server = await serveIpc(socket, handle);
  prune();
  setInterval(prune, PRUNE_MS);

  const shutdown = (code: number): void => {
    client?.stop();
    for (const slot of slots.values()) closeSession(slot);
    server.close();
    // 残ったエージェントは exit で止める
    process.exit(code);
  };

  /** 入れ替えの途中で、何回つなごうとしたか。いま試しているキー */
  let attempts = 0;
  let offered = '';
  let rotateTimer: NodeJS.Timeout | undefined;

  const offerKey = (): string => {
    // 次のキーを先に試す。ハブに届いていなければ断られるので、次は今のキーで届け直す
    offered = config.nextKey !== null && attempts++ % 2 === 0 ? config.nextKey : (config.key ?? '');
    return offered;
  };

  const saveKeys = (keys: Pick<Config, 'key' | 'nextKey' | 'keyAt'>): void => {
    // 読み直してから書く（CLI の登録を消さない）
    const next: Config = { ...loadConfig(home), ...keys };
    saveConfig(home, next);
    config = { ...config, ...keys };
  };

  /** 古くなったキーを入れ替える。新しいキーは、この端末で作り、ハブにはハッシュだけを送る */
  const rotate = (): void => {
    if (!welcomed || config.key === null) return;
    if (config.nextKey === null) {
      if (config.keyAt === null) {
        saveKeys({ key: config.key, nextKey: null, keyAt: Date.now() });
        return;
      }
      if (rotateMs === 0 || Date.now() - config.keyAt < rotateMs) return;
      saveKeys({ key: config.key, nextKey: randomBytes(32).toString('base64url'), keyAt: config.keyAt });
    }
    const next = config.nextKey;
    if (next !== null) sendHub({ type: 'rotate', hash: createHash('sha256').update(next).digest('hex') });
  };

  const welcomedWithKey = (): void => {
    if (config.nextKey !== null && offered === config.nextKey) {
      saveKeys({ key: config.nextKey, nextKey: null, keyAt: Date.now() });
      console.log('端末のキーを入れ替えました');
    }
    attempts = 0;
  };

  const schedule = (days: number): void => {
    rotateMs = days * dayMs;
    rotate();
    clearInterval(rotateTimer);
    rotateTimer = setInterval(rotate, rotateMs === 0 ? dayMs : Math.min(rotateMs, dayMs));
  };

  function connect(): void {
    attempts = 0;
    client = connectHub(config.hub ?? '', offerKey, config.access, {
      onOpen: () => {
        register();
        // start が失われていると queued のままになり、常駐が落ちたときに二度実行される
        for (const slot of slots.values()) if (slot.current !== null) sendHub({ type: 'start', id: slot.current.id });
        for (const frame of unacked.values()) sendHub(frame);
      },
      onFrame,
      onDown: () => {
        welcomed = false;
        for (const waiter of asked.values())
          waiter.reject(new IpcError(503, 'ハブとの接続が切れました（送れたかは分かりません）'));
        asked.clear();
      },
      onFatal: (why) => {
        console.error(why);
        // 起こし直しても直らない（失効・別の常駐が接続した）。0 で終えて、launchd に起こし直させない
        shutdown(0);
      },
    });
  }

  process.on('exit', () => killAllAgents());
  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));
  process.on('SIGHUP', () => shutdown(0));
  connect();
  console.log(`sympathy daemon ${VERSION}：${config.hub ?? ''} につなぎます`);
}
