// 依頼・返信 1 件の実行（ターン）：ファイルの取り寄せ・エージェントへの指示・中止・失敗の理由。
// 処理中の 1 件の状態は、ここだけが持つ。

import type { Activity, Message, ServerFrame } from '../../shared/protocol.ts';
import { profileOf } from './acp/profiles.ts';
import { ResumeFailed } from './acp/session.ts';
import { type Config, findProject, type Project } from './config.ts';
import type { Sessions } from './daemon-sessions.ts';
import { hubLogin } from './hub-http.ts';
import { promptFor } from './prompt.ts';
import { type Received, receiveFiles } from './received-files.ts';
import { conversationKey, forgetSession } from './store.ts';
import { describe, type Failure, failure, failureOf } from './turn-failure.ts';

const TURN_LIMIT_MS = 30 * 60 * 1000;
/** 中止を頼んでから、応えないエージェントを閉じるまで */
const CANCEL_GRACE_MS = 5000;

export interface Outcome {
  readonly failure: Failure | null;
  readonly text: string;
  /** 回答に添えるファイルの ID */
  readonly files: string[];
}

/** 処理中の 1 件 */
export interface Turn {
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

/** 配られて待っているもの。履歴は依頼を渡すときに添える */
export type Delivery = Extract<ServerFrame, { type: 'deliver' }>;

interface Running {
  readonly turn: Turn;
  readonly abort: (why: Failure) => void;
}

export interface Turns {
  /** 同じプロジェクトでは重ねて呼ばない */
  run(name: string, delivery: Delivery, onActivity: (activity: Activity) => void): Promise<Outcome>;
  /** 処理中の 1 件。なければ null */
  current(name: string): Turn | null;
  /** 処理中のものを中止する（なければ何もしない） */
  abort(name: string, summary: string): void;
}

export interface TurnsDeps {
  readonly home: string;
  readonly config: () => Config;
  readonly sessions: Sessions;
}

export function createTurns({ home, config, sessions }: TurnsDeps): Turns {
  const running = new Map<string, Running>();

  const run = async (name: string, delivery: Delivery, onActivity: (activity: Activity) => void): Promise<Outcome> => {
    const { message, rules } = delivery;
    const registered = findProject(config(), name);
    if (registered === null) return { failure: failure('このプロジェクトは登録から消えました'), text: '', files: [] };
    // ワークスペースの設定は、登録を狭めるだけ
    const project: Project = rules?.readOnly === true ? { ...registered, access: 'read' } : registered;
    const turn: Turn = { message, root: project.path, files: [], pending: 0, attach: rules?.attach !== false };
    let aborted: Failure | null = null;
    let grace: NodeJS.Timeout | undefined;
    const abort = (why: Failure): void => {
      if (aborted !== null) return;
      aborted = why;
      const session = sessions.current(name);
      if (session === null) return;
      session.cancel();
      grace = setTimeout(() => session.close(), CANCEL_GRACE_MS);
    };
    running.set(name, { turn, abort });
    const limit = setTimeout(() => abort(failure('30 分を超えたので中止しました')), TURN_LIMIT_MS);
    try {
      let received: Received[] = [];
      if (message.files.length > 0) {
        received = await receiveFiles(hubLogin(config()), home, project.name, message);
        const lost = received.filter((file) => file.path === null).length;
        if (lost > 0) console.error(`${name}：${message.id} のファイル ${String(lost)} 個を取り寄せられません`);
        // 取り寄せている間に中止されたものは、渡さない
        if (aborted !== null) return { failure: aborted, text: '', files: [] };
      }
      const text = promptFor(delivery, project.access, profileOf(project.agent).readsByCommand, received);
      const key = conversationKey(project.name, message.session);
      const wanted = { model: rules?.model ?? '', effort: rules?.effort ?? '' };
      if (wanted.model !== '' || wanted.effort !== '')
        console.log(`${name}：モデル ${wanted.model || '既定'}・思考の深さ ${wanted.effort || '既定'} で処理します`);
      const result = await sessions
        .acquire(name, project, key, wanted, onActivity)
        .prompt(text)
        .catch((e: unknown) => {
          if (!(e instanceof ResumeFailed) || aborted !== null) throw e;
          // 本文は渡っていないので、新しい会話で 1 回だけやり直せる
          forgetSession(home, key);
          sessions.close(name);
          return sessions.acquire(name, project, key, wanted, onActivity).prompt(text);
        });
      const stopped = aborted ?? failureOf(result, message.kind === 'reply' || turn.files.length > 0);
      if (aborted !== null) sessions.close(name);
      return { failure: stopped, text: result.text, files: turn.files };
    } catch (e) {
      sessions.close(name);
      return { failure: aborted ?? describe(e, project), text: '', files: turn.files };
    } finally {
      clearTimeout(limit);
      clearTimeout(grace);
      running.delete(name);
    }
  };

  return {
    run,
    current: (name) => running.get(name)?.turn ?? null,
    abort(name, summary) {
      running.get(name)?.abort(failure(summary));
    },
  };
}
