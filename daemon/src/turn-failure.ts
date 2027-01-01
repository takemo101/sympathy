// ターンの失敗の理由：エージェントの終わり方と、投げられた例外を、状態に出す文と返信の本文にする。

import { AcpClosed, AcpRemote } from './acp/connection.ts';
import { AgentProblem } from './acp/launch.ts';
import { profileOf } from './acp/profiles.ts';
import { AUTH_REQUIRED, type TurnResult } from './acp/session.ts';
import type { Project } from './config.ts';
import { messageOf } from './json.ts';

/** 失敗の理由。summary は状態とログに出すので本文を含めない。detail は返信の本文 */
export interface Failure {
  readonly summary: string;
  readonly detail: string;
}

export const failure = (summary: string): Failure => ({ summary, detail: summary });

export function describe(e: unknown, project: Project): Failure {
  if (e instanceof AgentProblem) return failure(e.message);
  const { label, login } = profileOf(project.agent);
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
    if (e.code === AUTH_REQUIRED) return failure(`${label} のログインが要ります（${login}）`);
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

/** 中止していないターンの終わり方が失敗なら、その理由。`answered` は、回答の文がなくてもよいか */
export function failureOf(result: TurnResult, answered: boolean): Failure | null {
  if (result.stopReason === 'refusal') return failure('エージェントが依頼を断りました');
  if (result.stopReason === 'max_tokens' || result.stopReason === 'max_turn_requests')
    return failure('エージェントが上限に達して途中で止まりました');
  if (result.stopReason !== 'cancelled' && (result.text !== '' || answered)) return null;
  // agy は、拒否されると end_turn のまま、何も言わずに終わることがある
  if (result.rejected.length > 0)
    return failure(
      `許していない操作（${result.rejected.join('・')}）を拒否したので、エージェントがターンを打ち切りました`,
    );
  return failure(
    result.stopReason === 'cancelled' ? 'エージェントが途中で止まりました' : 'エージェントが何も回答せずに終わりました',
  );
}
