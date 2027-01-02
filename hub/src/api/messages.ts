// 履歴・メッセージ 1 件・受信箱の値
import type { InboxRow, ShownMessage } from '../hub-types.ts';
import type { MessageSummary } from '../store-types.ts';

export interface MessagesData {
  readonly messages: MessageSummary[];
}

export interface MessageData {
  readonly message: ShownMessage;
}

export interface InboxData {
  readonly rows: InboxRow[];
}
