// 会話の画面のテストで使う、ワークスペース・セッションの用意と、画面の値（`/admin/api`）の読み方
import { grouped } from '../src/app/components/chat/grouping.ts';
import type { ChatLiveView, ChatView } from '../src/hub-types.ts';
import type { Client, TestHub } from './support.ts';

/** 画面の path に対応する、値と操作の口 */
export const api = (page: string): string => `/admin/api${page.slice('/admin'.length)}`;

/** 画面に出る発言の本文（古い順。画面と同じく、まとめて数える） */
export const bodies = (view: ChatLiveView): string[] => grouped(view.thread.messages).map(([m]) => m.body);

export const next = async (client: Client) => client.expect('deliver');

/** `hub` はテストのファイルが起こすので、呼ぶたびに取る。path は、画面の URL */
export function chatHelpers(hub: () => TestHub) {
  /** 成功した操作の、移動先 */
  async function moved(path: string, form: Record<string, string>): Promise<string> {
    const res = await hub().admin(api(path), form);
    const { to } = (await res.json()) as { to?: string };
    if (res.status !== 200 || to === undefined) throw new Error(`create failed: ${res.status}`);
    return to;
  }

  /** ワークスペースの画面の path */
  async function workspace(members: string[], name = 'ws'): Promise<string> {
    const path = await moved('/admin/chat', { name });
    const res = await hub().admin(
      `${api(path)}/members`,
      members.map((m): [string, string] => ['member', m]),
    );
    if (res.status !== 200) throw new Error(`set members failed: ${res.status}`);
    return path;
  }

  /** セッションの画面の path と id */
  async function session(workspacePath: string, title = 'topic') {
    const path = await moved(workspacePath, { title });
    return { path, id: path.split('/').at(-1) ?? '' };
  }

  /** 参加者が `app` と `lib` の 2 台で、セッションが 1 つ */
  async function room() {
    const a = await hub().machine('app');
    const b = await hub().machine('lib');
    const app = `${a.name}/app`;
    const lib = `${b.name}/lib`;
    const ws = await workspace([app, lib]);
    return { a, b, app, lib, ws, ...(await session(ws)) };
  }

  async function say(path: string, to: string, body: string): Promise<void> {
    const res = await hub().admin(api(path), { to, body });
    if (res.status !== 200) throw new Error(`send failed: ${res.status} ${await res.text()}`);
  }

  async function read<T>(url: string): Promise<T> {
    const res = await hub().admin(url);
    if (res.status !== 200) throw new Error(`read failed: ${url} ${res.status}`);
    return (await res.json()) as T;
  }

  /** 画面を開いたときの値 */
  const open = (path: string) => read<ChatView>(api(path));
  /** 画面が読み直す値 */
  const live = (path: string) => read<ChatLiveView>(`${api(path)}/live`);

  /** このセッションで、端末どうしの会話を許可する */
  const allow = (path: string) => hub().admin(`${api(path)}/talk`, { talk: 'on' });

  return { workspace, session, room, say, open, live, allow };
}
