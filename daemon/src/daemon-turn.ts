// 依頼・返信 1 件の実行（ターン）：ファイルの取り寄せ・エージェントへの指示・中止・失敗の理由。
// 処理中の 1 件の状態は、ここだけが持つ。

import type { Activity, HistoryEntry, Message, WorkspaceRules } from '../../shared/protocol.ts';
import { AcpClosed, AcpRemote } from './acp/connection.ts';
import { PROFILES } from './acp/profiles.ts';
import { AgentProblem, AUTH_REQUIRED, ResumeFailed } from './acp/session.ts';
import { type Received, receiveFiles } from './attachments.ts';
import { type Config, findProject, type Project } from './config.ts';
import type { Sessions } from './daemon-sessions.ts';
import { messageOf } from './json.ts';
import { promptFor } from './prompt.ts';
import { conversationKey, forgetSession } from './store.ts';

const TURN_LIMIT_MS = 30 * 60 * 1000;
/** 中止を頼んでから、応えないエージェントを閉じるまで */
const CANCEL_GRACE_MS = 5000;

/** 失敗の理由。summary は状態とログに出すので本文を含めない。detail は返信の本文 */
interface Failure {
  readonly summary: string;
  readonly detail: string;
}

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
export interface Delivery {
  readonly message: Message;
  readonly history: readonly HistoryEntry[];
  /** 同じ指示を同時に受けた、ほかの宛先 */
  readonly also: readonly string[];
  /** 話しかけてよい相手（F15） */
  readonly talk: readonly string[] | null;
  /** ワークスペースの振る舞いの設定（F16） */
  readonly rules: WorkspaceRules | null;
}

interface Running {
  readonly turn: Turn;
  readonly abort: (why: Failure) => void;
}

export interface Turns {
  /** 同じプロジェクトでは重ねて呼ばない */
  run(name: string, delivery: Delivery): Promise<Outcome>;
  /** 処理中の 1 件。なければ null */
  current(name: string): Turn | null;
  /** 処理中のものを中止する（なければ何もしない） */
  abort(name: string, summary: string): void;
}

export interface TurnsDeps {
  readonly home: string;
  readonly config: () => Config;
  readonly sessions: Sessions;
  /** 始めた記録を残す。残せなければ投げる */
  readonly markStarted: (id: string) => void;
  readonly noteActivity: (name: string, activity: Activity) => void;
}

const failure = (summary: string): Failure => ({ summary, detail: summary });

function describe(e: unknown, project: Project): Failure {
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
}

export function createTurns({ home, config, sessions, markStarted, noteActivity }: TurnsDeps): Turns {
  const running = new Map<string, Running>();

  const run = async (name: string, { message, history, also, talk, rules }: Delivery): Promise<Outcome> => {
    const registered = findProject(config(), name);
    if (registered === null) return { failure: failure('このプロジェクトは登録から消えました'), text: '', files: [] };
    // ワークスペースの設定は、登録を狭めるだけ
    const project: Project = rules?.readOnly === true ? { ...registered, access: 'read' } : registered;
    // start がハブに届かないまま常駐が止まると配り直されるので、実行の前に残す。残せなければ実行しない
    try {
      markStarted(message.id);
    } catch (e) {
      console.error(`始めた記録を書けません：${messageOf(e)}`);
      return { failure: failure('始めた記録を書けないので、実行しませんでした'), text: '', files: [] };
    }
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
      const readsByCommand = PROFILES.find((p) => p.id === project.agent)?.readsByCommand === true;
      let received: Received[] = [];
      if (message.files.length > 0) {
        const { hub, key, access } = config();
        received = await receiveFiles(hub ?? '', key ?? '', access, home, project.name, message);
        const lost = received.filter((file) => file.path === null).length;
        if (lost > 0) console.error(`${name}：${message.id} のファイル ${String(lost)} 個を取り寄せられません`);
        // 取り寄せている間に中止されたものは、渡さない
        if (aborted !== null) return { failure: aborted, text: '', files: [] };
      }
      const text = promptFor(message, history, also, talk, rules, project.access, readsByCommand, received);
      const key = conversationKey(project.name, message.session);
      const wanted = { model: rules?.model ?? '', effort: rules?.effort ?? '' };
      if (wanted.model !== '' || wanted.effort !== '')
        console.log(`${name}：モデル ${wanted.model || '既定'}・思考の深さ ${wanted.effort || '既定'} で処理します`);
      const onActivity = (activity: Activity): void => noteActivity(name, activity);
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
