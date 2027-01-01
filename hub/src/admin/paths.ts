// 管理画面の中の URL。画面のリンクと、操作の後の移動先で同じものを使う
import type { Scope } from '../hub-types.ts';

/** 会話の画面。`session` がなければ、ワークスペースの画面 */
export const chatPath = (workspace: string, session?: string | null): string =>
  `/admin/chat/${encodeURIComponent(workspace)}${session ? `/${encodeURIComponent(session)}` : ''}`;

export const filePath = (id: string): string => `/admin/files/${encodeURIComponent(id)}`;

export function scopeQuery(scope: Scope | null): string {
  if (scope === null) return '';
  const { workspace, session } = scope;
  return `?${new URLSearchParams(session === null ? { workspace } : { workspace, session })}`;
}
