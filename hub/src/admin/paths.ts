// 管理画面の中の URL。画面のリンクと、操作の後の移動先で同じものを使う
import type { Scope } from '../hub-types.ts';

/** 会話の画面。`session` がなければ、ワークスペースの画面 */
export const chatPath = (workspace: string, session?: string | null): string =>
  `/admin/chat/${encodeURIComponent(workspace)}${session ? `/${encodeURIComponent(session)}` : ''}`;

export const machinePath = (name: string): string => `/admin/machines/${encodeURIComponent(name)}`;

export const artifactPath = (id: string): string => `/admin/artifacts/${encodeURIComponent(id)}`;
/** ワークスペースのアーティファクトの一覧。セッションでは分けない */
export const artifactsPath = (workspace: string): string =>
  `/admin/artifacts${scopeQuery({ workspace, session: null })}`;

export const filePath = (id: string): string => `/admin/files/${encodeURIComponent(id)}`;
export const viewPath = (id: string): string => `${filePath(id)}/view`;
export const framePath = (id: string): string => `${filePath(id)}/frame`;
export const pdfPath = (id: string): string => `${filePath(id)}/pdf`;

export function scopeQuery(scope: Scope | null): string {
  if (scope === null) return '';
  const { workspace, session } = scope;
  return `?${new URLSearchParams(session === null ? { workspace } : { workspace, session })}`;
}
