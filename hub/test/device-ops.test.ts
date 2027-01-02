// 端末からの操作（F19）：ワークスペースとセッションを作り、セッションへ依頼を投稿する
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestHub } from './support.ts';

let hub: TestHub;
beforeAll(async () => {
  hub = await TestHub.start();
});
afterAll(async () => {
  await hub.close();
});

interface Listed {
  readonly id: string;
  readonly name: string;
  readonly instructions?: string;
  readonly members: { address: string; role?: string; readOnly?: boolean }[];
  readonly sessions: { id: string; title: string; talk: boolean }[];
}

/** 端末の CLI と同じ呼び方 */
const call = (key: string, path: string, body?: unknown) =>
  fetch(`${hub.origin}/v1/workspaces${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${key}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const idOf = async (response: Response): Promise<string> => {
  expect(response.status).toBe(201);
  // 形は、次の呼び出しで使えることで確かめる
  const created: { id: string } = await response.json();
  return created.id;
};

const listed = async (key: string, id: string): Promise<Listed> => {
  const list: { workspaces: Listed[] } = await (await call(key, '')).json();
  const found = list.workspaces.find((w) => w.id === id);
  if (found === undefined) throw new Error('no workspace');
  return found;
};

const allow = (name: string) => hub.admin(`/admin/api/machines/${name}/manage`, { manage: 'on' });

describe('端末からのワークスペースの操作', () => {
  it('持ち主が許可した端末だけが作り、設定を変えられる', async () => {
    const owner = await hub.addMachine(false);
    const other = await hub.machine('app');
    expect((await call('wrong', '')).status).toBe(401);
    expect((await call(owner.key, '')).status).toBe(403);
    expect((await call(owner.key, '', { name: 'x' })).status).toBe(403);
    // 依頼の許可だけなら、投稿先の一覧は見られるが、変えられない
    expect((await call(other.key, '')).status).toBe(200);
    expect((await call(other.key, '', { name: 'x' })).status).toBe(403);

    await allow(owner.name);
    const id = await idOf(await call(owner.key, '', { name: ' 端末から ' }));
    const address = `${other.name}/app`;
    expect((await call(owner.key, `/${id}/members`, { add: [address] })).status).toBe(200);
    expect((await call(owner.key, `/${id}`, { instructions: '全員への指示' })).status).toBe(200);
    expect((await call(owner.key, `/${id}/member`, { address, role: '担当', readOnly: true })).status).toBe(200);
    const session = await idOf(await call(owner.key, `/${id}/sessions`, { title: '作業', talk: true }));

    expect(await listed(owner.key, id)).toMatchObject({
      name: '端末から',
      instructions: '全員への指示',
      members: [{ address, role: '担当', readOnly: true }],
      sessions: [{ id: session, title: '作業', talk: true }],
    });
    // 操作を許可していない端末には、指示と役割を返さない
    const seen = await listed(other.key, id);
    expect(seen.instructions).toBeUndefined();
    expect(seen.members).toEqual([{ address }]);
    // 1 つだけ変えても、ほかは残る
    await call(owner.key, `/${id}/member`, { address, role: '新しい担当' });
    expect((await listed(owner.key, id)).members).toMatchObject([{ role: '新しい担当', readOnly: true }]);

    expect((await call(owner.key, `/${id}/members`, { add: ['nobody/none'] })).status).toBe(400);
    expect((await call(owner.key, `/${id}/member`, { address: 'nobody/none', role: 'x' })).status).toBe(404);
    expect((await call(owner.key, `/${id}`, { name: '' })).status).toBe(400);
    expect((await call(owner.key, '/nothing', { name: 'x' })).status).toBe(404);
    expect((await call(owner.key, `/${id}/members`, { remove: [address] })).status).toBe(200);
    expect((await listed(owner.key, id)).members).toEqual([]);
  });

  it('セッションへの依頼は、参加者にだけ届き、返事が画面の会話に残る', async () => {
    const owner = await hub.addMachine(false);
    await allow(owner.name);
    const worker = await hub.machine('app', 'outside');
    const id = await idOf(await call(owner.key, '', { name: '投稿' }));
    const address = `${worker.name}/app`;
    await call(owner.key, `/${id}/members`, { add: [address] });
    await call(owner.key, `/${id}`, { instructions: '丁寧に' });
    const session = await idOf(await call(owner.key, `/${id}/sessions`, {}));

    // 参加していない端末から（第三者）
    const third = await hub.machine();
    third.client.send({
      type: 'send',
      ref: 'r1',
      from: '@cli',
      to: address,
      body: '外からの要望',
      cause: null,
      files: [],
      session,
    });
    const requestId = (await third.client.expect('sent')).id;
    const delivery = await worker.client.expect('deliver');
    expect(delivery.message).toMatchObject({ id: requestId, from: `${third.name}/@cli`, session });
    expect(delivery.rules).toMatchObject({ common: '丁寧に' });
    await worker.client.done(requestId, true, '引き受けました');
    expect((await third.client.delivered()).body).toBe('引き受けました');

    const page = await (await hub.admin(`/admin/api/chat/${id}/${session}`)).text();
    expect(page).toContain('外からの要望');
    expect(page).toContain('引き受けました');

    const refused = async (to: string, into: string) => {
      third.client.send({
        type: 'send',
        ref: 'r2',
        from: '@cli',
        to,
        body: 'x',
        cause: null,
        files: [],
        session: into,
      });
      return (await third.client.expect('error')).message;
    };
    expect(await refused(`${worker.name}/outside`, session)).toContain('参加者ではありません');
    expect(await refused(address, 'no-such-session')).toContain('そのセッションはありません');
    // 別の端末への依頼の許可がなければ、セッションを指定しても送れない
    await hub.admin(`/admin/api/machines/${third.name}/reach`, { reach: 'off' });
    expect(await refused(address, session)).toContain('他の端末');
  });
});
