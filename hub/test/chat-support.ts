// 会話の画面のテストで使う、ワークスペース・セッションの用意と画面の読み方
import type { Client, TestHub } from './support.ts';

/** 画面に出た発言の本文（古い順） */
export const bodies = (html: string): string[] =>
  [...html.matchAll(/<div class="body"[^>]*>([^<]*)</g)].map((m) => m[1] ?? '');

export const next = async (client: Client) => client.expect('deliver');

/** `hub` はテストのファイルが起こすので、呼ぶたびに取る */
export function chatHelpers(hub: () => TestHub) {
  /** ワークスペースの画面の path */
  async function workspace(members: string[], name = 'ws'): Promise<string> {
    const path = (await hub().admin('/admin/chat', { name })).headers.get('Location') ?? '';
    const res = await hub().admin(
      `${path}/members`,
      members.map((m): [string, string] => ['member', m]),
    );
    if (res.status !== 303) throw new Error(`set members failed: ${res.status}`);
    return path;
  }

  /** セッションの画面の path と id */
  async function session(workspacePath: string, title = 'topic') {
    const path = (await hub().admin(workspacePath, { title })).headers.get('Location') ?? '';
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
    const res = await hub().admin(path, { to, body });
    if (res.status !== 303) throw new Error(`send failed: ${res.status} ${await res.text()}`);
  }

  const live = async (path: string): Promise<string> => (await hub().admin(`${path}/live`)).text();

  /** このセッションで、端末どうしの会話を許可する */
  const allow = (path: string) => hub().admin(`${path}/talk`, { talk: 'on' });

  return { workspace, session, room, say, live, allow };
}
