import type { FileRef } from '../../../shared/protocol.ts';
import type { ChatView } from '../hub-types.ts';

/** 画面を出し直すときの、失敗の理由と打ちかけの内容 */
export interface ChatForm {
  readonly workspaceError?: string;
  readonly sessionError?: string;
  readonly renameError?: string;
  readonly memberError?: string;
  readonly rulesError?: string;
  readonly sendError?: string;
  readonly to?: readonly string[] | undefined;
  readonly body?: string;
  /** 受信箱に置く（F26） */
  readonly later?: boolean;
  /** 上げ終えた添付 */
  readonly files?: readonly FileRef[];
}

export type Current = NonNullable<ChatView['current']>;

export const Alert = ({ text }: { text: string | undefined }) =>
  text === undefined ? null : (
    <p class="alert" role="alert">
      {text}
    </p>
  );
