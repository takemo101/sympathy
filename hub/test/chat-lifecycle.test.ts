// 会話の画面：断る指示と失敗、処理中の表示と中止、削除
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LIMITS } from '../../shared/protocol.ts';
import type { MessageSummary } from '../src/store-types.ts';
import { api, bodies, chatHelpers } from './chat-support.ts';
import { TestHub } from './support.ts';

let hub: TestHub;
beforeAll(async () => {
  hub = await TestHub.start();
});
afterAll(async () => {
  await hub.close();
});

const { room, say, open, live, allow } = chatHelpers(() => hub);

const history = async () =>
  ((await (await hub.admin('/admin/api/messages')).json()) as { messages: (MessageSummary & { session: string })[] })
    .messages;

describe('断る指示と失敗', () => {
  it('参加者でない宛先・大きすぎる本文・空・未完了の上限は、理由を返して送らない', async () => {
    const { b, lib, path } = await room();
    const outsider = await hub.machine('out');
    const refused = async (to: string, body: string) => {
      const res = await hub.admin(api(path), { to, body });
      expect(res.status).toBe(400);
      return ((await res.json()) as { error: string }).error;
    };
    expect(await refused(`${outsider.name}/out`, 'not-a-member')).toContain('参加者から宛先を選んでください');
    await refused(lib, 'x'.repeat(LIMITS.body + 1));
    await refused(lib, '  \r\n ');
    await outsider.client.peers();
    await b.client.peers();

    for (let i = 0; i < LIMITS.pending; i++) await say(path, lib, `n${i}`);
    expect(await refused(lib, 'over-the-limit')).toContain(`${LIMITS.pending} 件`);
    expect(bodies(await live(path))).not.toContain('over-the-limit');
  });

  it('宛先の機械が失効したら、指示には失敗の回答が画面に出る', async () => {
    const { b, lib, path } = await room();
    await say(path, lib, 'instruction');
    await b.client.delivered();
    expect((await hub.admin(`/admin/api/machines/${b.name}/revoke`, {})).status).toBe(200);
    const view = await live(path);
    expect(bodies(view)).toEqual(['instruction', '宛先の端末が失効したため、処理できませんでした。']);
    expect(view.thread.messages.at(-1)?.ok).toBe(false);
    // 参加の登録も消える：同じ名前で作った端末が、参加を引き継がない
    expect(view.members.map((m) => m.address)).not.toContain(lib);
  });

  it('処理中に切断した依頼は、そう表示する', async () => {
    const { b, lib, path } = await room();
    await say(path, lib, 'long-task');
    const request = await b.client.delivered();
    b.client.send({ type: 'start', id: request.id });
    await b.client.peers();
    const phases = async () => (await live(path)).thread.pending.map((p) => p.phase);
    expect(await phases()).toEqual(['running']);
    await b.client.disconnect();
    expect(await phases()).toEqual(['interrupted']);
  });

  it('参加者の接続と処理中を出す', async () => {
    const { b, path } = await room();
    b.client.send({
      type: 'status',
      projects: [{ name: 'lib', running: true, queued: 0, since: Date.now(), error: null, activity: null }],
    });
    await b.client.peers();
    const member = async () => (await live(path)).members.find((m) => m.address.endsWith('/lib'));
    expect(await member()).toMatchObject({ link: 'online', busy: true });
    await b.client.disconnect();
    expect(await member()).toMatchObject({ link: 'offline', busy: false });
  });
});

describe('処理中の表示と中止', () => {
  it('作業の種類と経過時間を出し、止めると端末に取り消しを伝えて、どこにも返信しない', async () => {
    const { a, b, app, lib, path } = await room();
    await allow(path);
    await say(path, app, 'ask lib');
    const instruction = await a.client.delivered();
    const asked = await a.client.request('app', lib, 'question', instruction.id);
    await b.client.delivered();
    b.client.send({ type: 'start', id: asked });
    b.client.send({
      type: 'status',
      projects: [{ name: 'lib', running: true, queued: 0, since: 1, error: null, activity: 'execute' }],
    });
    await b.client.peers();
    const row = (await live(path)).thread.pending.find((p) => p.address === lib);
    expect(row).toMatchObject({ id: asked, phase: 'running', activity: 'execute', seconds: expect.any(Number) });

    expect((await hub.admin(`${api(path)}/stop`, { id: asked })).status).toBe(200);
    expect((await b.client.expect('cancel')).id).toBe(asked);
    // 依頼主のエージェントは起こさない
    await a.client.peers();
    await b.client.done(asked, true, '遅れた回答');
    const after = await live(path);
    expect(bodies(after)).toContain('持ち主が止めました。');
    expect(bodies(after)).not.toContain('遅れた回答');
    // 止めた行だけが消え、指示を受けた側の行は残る
    expect(after.thread.pending.map((p) => p.address)).toEqual([app]);
    await a.client.peers();
  });
});

describe('削除', () => {
  it('セッションを消すと、発言が消え、処理中は取り消され、後の done は何も作らない', async () => {
    const { a, b, app, lib, ws, path, id } = await room();
    await say(path, app, 'keep running');
    await say(path, lib, 'queued');
    const running = await a.client.delivered();
    const queued = await b.client.delivered();
    a.client.send({ type: 'start', id: running.id });
    await a.client.peers();

    expect(await (await hub.admin(`${api(path)}/delete`, {})).json()).toEqual({ ok: true, to: ws });
    expect((await a.client.expect('cancel')).id).toBe(running.id);
    expect((await b.client.expect('cancel')).id).toBe(queued.id);
    expect(await a.client.rejected('app', lib, 'late', running.id)).toBe('bad_cause');
    await a.client.done(running.id, true, 'late answer');
    expect((await hub.admin(api(path))).status).toBe(404);
    const left = await history();
    expect(left.map((m) => m.id)).not.toContain(running.id);
    expect(left.map((m) => m.session)).not.toContain(id);
    expect(left.map((m) => m.to)).not.toContain(lib);
  });

  it('ワークスペースを消すと、中のセッションも消える。端末の登録は残る', async () => {
    const { a, app, ws, path } = await room();
    await say(path, app, 'work');
    const running = await a.client.delivered();
    expect(await (await hub.admin(`${api(ws)}/delete`, {})).json()).toEqual({ ok: true, to: '/admin/chat' });
    expect((await a.client.expect('cancel')).id).toBe(running.id);
    expect((await hub.admin(api(ws))).status).toBe(404);
    expect((await hub.admin(api(path))).status).toBe(404);
    expect((await open('/admin/chat')).workspaces.map((w) => w.id)).not.toContain(ws.split('/').at(-1));
    expect((await a.client.peers()).map((peer) => peer.address)).toContain(app);
  });
});
