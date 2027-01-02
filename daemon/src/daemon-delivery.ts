// 配達の状態の持ち主：プロジェクトごとの待ち（1 件ずつ処理する）・done-ok 待ち・始めた記録と、
// その状況の知らせ。規則は docs/protocol.md。待ち・処理中・done-ok 待ちはメモリだけ（消えたら、ハブの状態から立て直す）。

import { BODY_SIZE } from '../../shared/limit-text.ts';
import {
  type Activity,
  CLI_PROJECT,
  type ClientFrame,
  LIMITS,
  type Message,
  type ProjectStatus,
  parseAddress,
  utf8Length,
} from '../../shared/protocol.ts';
import { type Config, findProject } from './config.ts';
import type { Sessions } from './daemon-sessions.ts';
import type { Delivery, Outcome } from './daemon-turn.ts';
import { messageOf } from './json.ts';
import { readStarted, record, writeStarted } from './store.ts';
import { failure } from './turn-failure.ts';

const ACTIVITY_MS = 2000;
const CUT_NOTE = `\n…（${BODY_SIZE} を超えた分は切りました）`;

interface Slot {
  readonly name: string;
  queue: Delivery[];
  current: Message | null;
  since: number | null;
  /** 処理中の作業の種類 */
  activity: Activity | null;
  /** 直近の失敗の理由（次に成功したら null） */
  error: string | null;
}

export interface Deliveries {
  deliver(delivery: Delivery): void;
  /** ハブの取り消し */
  cancel(id: string): void;
  /** ハブが done を受け取った */
  acknowledge(id: string): void;
  /** 状況が変わっていれば、ハブに知らせる */
  report(): void;
  /** 次の report で、変わっていなくても知らせる */
  resetStatus(): void;
  /** register に載せる、持っているメッセージの ID */
  active(): string[];
  /** 接続し直したときの送り直し */
  resend(): void;
  /** 待ちを持ったことのあるプロジェクト（写し） */
  names(): string[];
  busy(name: string): boolean;
  state(name: string): { readonly running: string | null; readonly queued: number; readonly error: string | null };
  /** 待ちを失敗として返して捨て、直近の失敗も忘れる */
  drop(name: string, why: string): void;
}

export interface DeliveriesDeps {
  readonly home: string;
  readonly config: () => Config;
  readonly welcomed: () => boolean;
  readonly sendHub: (frame: ClientFrame) => boolean;
  readonly sessions: Sessions;
  readonly run: (name: string, delivery: Delivery, onActivity: (activity: Activity) => void) => Promise<Outcome>;
  readonly abort: (name: string, summary: string) => void;
  /** `@cli` 宛ての返信を、待っている send に渡す */
  readonly acceptReply: (message: Message) => void;
}

/** 返信の本文を上限に収める（文字の途中で切らない） */
function clip(text: string): string {
  if (utf8Length(text) <= LIMITS.body) return text;
  const bytes = new TextEncoder().encode(text);
  let end = LIMITS.body - utf8Length(CUT_NOTE);
  while (((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return `${new TextDecoder().decode(bytes.slice(0, end))}${CUT_NOTE}`;
}

export function createDeliveries(deps: DeliveriesDeps): Deliveries {
  const { home, config, welcomed, sendHub, sessions, run, abort, acceptReply } = deps;
  const slots = new Map<string, Slot>();
  /** 待ちと処理中のメッセージ */
  const held = new Set<string>();
  /** done-ok を待っている done */
  const unacked = new Map<string, ClientFrame>();
  /** 始めたメッセージ（ディスクにも残す） */
  const started = readStarted(home);
  let lastStatus = '';

  const slotOf = (name: string): Slot => {
    const found = slots.get(name);
    if (found !== undefined) return found;
    const slot: Slot = { name, queue: [], current: null, since: null, activity: null, error: null };
    slots.set(name, slot);
    return slot;
  };

  /** 状態が変わったら知らせる（管理画面の監視用） */
  const report = (): void => {
    if (!welcomed()) return;
    const projects: ProjectStatus[] = config().projects.map((p) => {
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
  const noteActivity = (name: string, activity: Activity): void => {
    const slot = slots.get(name);
    if (slot === undefined || slot.current === null || slot.activity === activity) return;
    slot.activity = activity;
    if (activityTimer === undefined) {
      activityTimer = setTimeout(() => {
        activityTimer = undefined;
        report();
      }, ACTIVITY_MS);
    }
  };

  /**
   * start がハブに届かないまま常駐が止まると配り直されるので、実行の前に残す。
   * 残せなければ実行せず、その結果を返す
   */
  const markStarted = (id: string): Outcome | null => {
    started.add(id);
    try {
      writeStarted(home, started);
      return null;
    } catch (e) {
      console.error(`始めた記録を書けません：${messageOf(e)}`);
      return { failure: failure('始めた記録を書けないので、実行しませんでした'), text: '', files: [] };
    }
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

  /** 1 つのプロジェクトの待ちを、順に 1 件ずつ（処理中でないときだけ呼ぶ） */
  const pump = async (slot: Slot): Promise<void> => {
    for (let next = slot.queue.shift(); next !== undefined; next = slot.queue.shift()) {
      const { message } = next;
      sessions.keep(slot.name);
      slot.current = message;
      slot.since = Date.now();
      sendHub({ type: 'start', id: message.id });
      report();
      let outcome = markStarted(message.id);
      if (outcome === null) outcome = await run(slot.name, next, (activity) => noteActivity(slot.name, activity));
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
    sessions.closeLater(slot.name);
  };

  return {
    deliver(delivery) {
      const { message } = delivery;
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
          acceptReply(message);
          finish(message, true, '', []);
        } else refuse(message, 'CLI は依頼を受けられません。プロジェクトに送ってください');
        return;
      }
      if (findProject(config(), name) === null) {
        refuse(message, 'このプロジェクトは登録されていません');
        return;
      }
      const slot = slotOf(name);
      held.add(message.id);
      slot.queue.push(delivery);
      console.log(`${name}：${message.id} を受け取りました（${message.from} から）`);
      if (slot.current === null) void pump(slot);
      else report();
    },
    /** 待ちは捨て、処理中は中止する。知らない ID は無視（docs/protocol.md 規則10） */
    cancel(id) {
      unacked.delete(id);
      forgetStarted(id);
      if (!held.delete(id)) return;
      for (const slot of slots.values()) {
        if (slot.current?.id === id) abort(slot.name, '取り消されました');
        else slot.queue = slot.queue.filter((item) => item.message.id !== id);
      }
      console.log(`${id} は取り消されました`);
      report();
    },
    acknowledge(id) {
      unacked.delete(id);
      forgetStarted(id);
    },
    report,
    resetStatus() {
      lastStatus = '';
    },
    active() {
      // 上限を超えても、処理中と done-ok 待ちは必ず入れる（落とすと、ハブが失敗にする）
      const running: string[] = [];
      const queued: string[] = [];
      for (const slot of slots.values()) {
        if (slot.current !== null) running.push(slot.current.id);
        for (const { message } of slot.queue) queued.push(message.id);
      }
      return [...running, ...unacked.keys(), ...queued].slice(0, LIMITS.active);
    },
    resend() {
      // start が失われていると queued のままになり、常駐が落ちたときに二度実行される
      for (const slot of slots.values()) if (slot.current !== null) sendHub({ type: 'start', id: slot.current.id });
      for (const frame of unacked.values()) sendHub(frame);
    },
    names: () => [...slots.keys()],
    busy: (name) => (slots.get(name)?.current ?? null) !== null,
    state(name) {
      const slot = slots.get(name);
      return { running: slot?.current?.id ?? null, queued: slot?.queue.length ?? 0, error: slot?.error ?? null };
    },
    drop(name, why) {
      const slot = slots.get(name);
      if (slot === undefined) return;
      for (const { message } of slot.queue) refuse(message, why);
      slot.queue = [];
      slot.error = null;
    },
  };
}
