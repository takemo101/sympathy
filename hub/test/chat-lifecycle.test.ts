// 会話の画面：断る指示と失敗、処理中の表示と中止、削除
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LIMITS } from '../../shared/protocol.ts';
import { bodies, chatHelpers } from './chat-support.ts';
import { TestHub } from './support.ts';

let hub: TestHub;
beforeAll(async () => {
  hub = await TestHub.start();
});
afterAll(async () => {
  await hub.close();
});

const { room, say, live, allow } = chatHelpers(() => hub);

describe('断る指示と失敗', () => {
  it('参加者でない宛先・大きすぎる本文・空・未完了の上限は、理由を出して打ちかけを残す', async () => {
    const { b, lib, path } = await room();
    const outsider = await hub.machine('out');
    const refused = async (to: string, body: string) => {
      const res = await hub.admin(path, { to, body });
      expect(res.status).toBe(400);
      const page = await res.text();
      expect(page).toContain('role="alert"');
      return page;
    };
    expect(await refused(`${outsider.name}/out`, 'keep-this-draft')).toContain('keep-this-draft');
    await refused(lib, 'x'.repeat(LIMITS.body + 1));
    await refused(lib, '  \r\n ');
    await outsider.client.peers();
    await b.client.peers();

    for (let i = 0; i < LIMITS.pending; i++) await say(path, lib, `n${i}`);
    expect(await refused(lib, 'over-the-limit')).toContain(`${LIMITS.pending} 件`);
    expect(await live(path)).not.toContain('over-the-limit');
  });

  it('宛先の機械が失効したら、指示には失敗の回答が画面に出る', async () => {
    const { b, lib, path } = await room();
    await say(path, lib, 'instruction');
    await b.client.delivered();
    await hub.admin(`/admin/machines/${b.name}/revoke`, {});
    const html = await live(path);
    expect(bodies(html)).toEqual(['instruction', '宛先の端末が失効したため、処理できませんでした。']);
    expect(html).toContain('失敗');
    // 参加の登録も消える：同じ名前で作った端末が、参加を引き継がない
    expect(html).not.toContain(`data-address="${lib}"`);
  });

  it('処理中に切断した依頼は、そう表示する', async () => {
    const { b, lib, path } = await room();
    await say(path, lib, 'long-task');
    const request = await b.client.delivered();
    b.client.send({ type: 'start', id: request.id });
    await b.client.peers();
    expect(await live(path)).toContain('<li class="running"');
    await b.client.disconnect();
    const html = await live(path);
    expect(html).toContain('<li class="interrupted"');
    expect(html).toContain('処理中に切断しました');
  });

  it('参加者の接続と処理中を出す', async () => {
    const { b, path } = await room();
    b.client.send({
      type: 'status',
      projects: [{ name: 'lib', running: true, queued: 0, since: Date.now(), error: null, activity: null }],
    });
    await b.client.peers();
    // 応答には他の端末の状態も入るので、参加者の一覧だけを見る
    const members = async () => /<ul class="members".*?<\/ul>/s.exec(await live(path))?.[0] ?? '';
    expect(await members()).toContain('接続中・処理中');
    await b.client.disconnect();
    const html = await members();
    expect(html).toContain('切断');
    expect(html).not.toContain('処理中');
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
    const before = await live(path);
    expect(before).toContain('コマンドを実行しています');
    expect(before).toMatch(/<time data-seconds="\d+">0:0\d</);

    expect((await hub.admin(`${path}/stop`, { id: asked })).status).toBe(303);
    expect((await b.client.expect('cancel')).id).toBe(asked);
    // 依頼主のエージェントは起こさない
    await a.client.peers();
    await b.client.done(asked, true, '遅れた回答');
    const after = await live(path);
    expect(after).toContain('持ち主が止めました。');
    expect(after).not.toContain('遅れた回答');
    // 止めた行だけが消え、指示を受けた側の行は残る
    expect(after).not.toContain(`data-address="${lib}"><span class="avatar`);
    expect(after).toContain(`data-address="${app}"><span class="avatar`);
    await a.client.peers();
  });

  it('送った後は、本文のメンションで付いた宛先を引き継がない', async () => {
    const { app, lib, path } = await room();
    const res = await hub.admin(path, [
      ['to', app],
      ['to', lib],
      ['body', `@${lib} 見て`],
    ]);
    const query = new URL(res.headers.get('Location') ?? '', 'http://x').searchParams;
    expect(query.getAll('to')).toEqual([app]);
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

    expect((await hub.admin(`${path}/delete`, {})).headers.get('Location')).toBe(ws);
    expect((await a.client.expect('cancel')).id).toBe(running.id);
    expect((await b.client.expect('cancel')).id).toBe(queued.id);
    expect(await a.client.rejected('app', lib, 'late', running.id)).toBe('bad_cause');
    await a.client.done(running.id, true, 'late answer');
    expect((await hub.admin(path)).status).toBe(404);
    const history = await (await hub.admin('/admin/messages')).text();
    expect(history).not.toContain(`/admin/messages/${running.id}`);
    expect(history).not.toContain(id);
  });

  it('ワークスペースを消すと、中のセッションも消える。端末の登録は残る', async () => {
    const { a, app, ws, path } = await room();
    await say(path, app, 'work');
    const running = await a.client.delivered();
    expect((await hub.admin(`${ws}/delete`, {})).headers.get('Location')).toBe('/admin/chat');
    expect((await a.client.expect('cancel')).id).toBe(running.id);
    expect((await hub.admin(ws)).status).toBe(404);
    expect((await hub.admin(path)).status).toBe(404);
    expect((await a.client.peers()).map((peer) => peer.address)).toContain(app);
  });
});
