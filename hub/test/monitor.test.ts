import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { OverviewData, ProjectData } from '../src/api/machines.ts';
import { type Client, TestHub } from './support.ts';

let hub: TestHub;
beforeAll(async () => {
  hub = await TestHub.start();
});
afterAll(async () => {
  await hub.close();
});

const overview = async () => ((await (await hub.admin('/admin/api')).json()) as OverviewData).overview;

const machine = async (name: string) => (await overview()).machines.find((m) => m.name === name);
const project = async (address: string) => (await overview()).projects.find((p) => p.address === address);

/** 新しい順の、この端末の出来事 */
const history = async (name: string): Promise<string[]> =>
  (await overview()).events.filter((e) => e.machine === name).map((e) => e.kind);

const storage = () => hub.server.getWorker().getDurableObjectStorage('HUB', { name: 'hub' });

async function ping(client: Client): Promise<void> {
  const pong = Promise.withResolvers<void>();
  client.socket.once('message', () => pong.resolve());
  client.socket.send('ping');
  await pong.promise;
}

describe('端末の監視', () => {
  it('プロジェクトの詳細に、参加中のワークスペースと、最近の依頼の結果を出す', async () => {
    const { name, client } = await hub.machine('app');
    const address = `${name}/app`;
    const detail = async () => (await (await hub.admin(`/admin/api/projects/${address}`)).json()) as ProjectData;
    expect((await detail()).usage.workspaces).toEqual([]);
    expect((await hub.admin(`/admin/api/projects/${name}/none`)).status).toBe(404);

    const created = (await (await hub.admin('/admin/api/chat', { name: '詳細の確認' })).json()) as { to: string };
    const workspace = created.to.split('/').at(-1) ?? '';
    await hub.admin(`/admin/api/chat/${workspace}/members`, { member: address });
    // 返信が同じ接続に戻らないよう、別の端末から頼む
    const other = await hub.machine();
    const failing = await other.client.request('@cli', address, '<img src=x> 失敗する依頼');
    await client.delivered();
    await client.done(failing, false, 'no');
    await other.client.delivered();
    await other.client.request('@cli', address, '待っている依頼');

    const { usage } = await detail();
    expect(usage.workspaces).toMatchObject([{ id: workspace, name: '詳細の確認' }]);
    // 新しい順
    expect(usage.recent.map((r) => r.excerpt)).toEqual(['待っている依頼', '<img src=x> 失敗する依頼']);
    expect(usage.recent[1]?.ok).toBe(false);
  });

  it('接続中の版を出し、常駐を止めると切断になる', async () => {
    const { name, client } = await hub.machine('app');
    expect(await machine(name)).toMatchObject({ link: 'online', version: '0.1.0' });

    await client.disconnect();
    expect((await machine(name))?.link).toBe('offline');
    expect(await history(name)).toEqual(['disconnected', 'connected']);
  });

  it('close を送らずに落ちた常駐も切断になる', async () => {
    const { name, client } = await hub.machine('app');
    hub.server.clearLogs();
    client.socket.terminate();
    await vi.waitFor(async () => expect(await history(name)).toEqual(['disconnected', 'connected']));
    expect((await machine(name))?.link).toBe('offline');
    expect(hub.server.getLogs().filter((log) => log.level === 'error')).toEqual([]);
  });

  it('処理中と待ちと直近の失敗を出し、切断した機械の状態は出さない', async () => {
    const { name, key, client } = await hub.machine('app', 'web');
    const since = Date.now() - 65_000;
    client.send({
      type: 'status',
      projects: [
        { name: 'app', running: true, queued: 2, since, error: null, activity: null },
        { name: 'web', running: false, queued: 0, since: null, error: '<b>起動できません</b>', activity: null },
      ],
    });
    await client.peers();
    expect((await project(`${name}/app`))?.status).toMatchObject({ running: true, queued: 2, since, error: null });
    expect((await project(`${name}/web`))?.status).toMatchObject({
      running: false,
      queued: 0,
      error: '<b>起動できません</b>',
    });

    client.send({
      type: 'status',
      projects: [{ name: 'app', running: false, queued: 0, since: null, error: null, activity: null }],
    });
    await client.peers();
    expect((await project(`${name}/app`))?.status).toMatchObject({ running: false, queued: 0 });

    client.send({
      type: 'status',
      projects: [{ name: 'app', running: true, queued: 1, since, error: '失敗', activity: null }],
    });
    await client.peers();
    await client.disconnect();
    expect((await project(`${name}/app`))?.status).toBeNull();

    // つなぎ直した直後は、前の接続の状態を引き継がない
    const again = await hub.open(key);
    await again.register(['app', 'web']);
    expect((await project(`${name}/app`))?.status).toMatchObject({ running: false, queued: 0, error: null });
  });

  it('役割の説明を、宛先の一覧と概要に出す', async () => {
    const { name, client } = await hub.machine();
    const description = '<i>API の担当</i>';
    await client.register([{ name: 'api', agent: 'codex', access: 'write', description }]);
    expect((await client.peers()).find((p) => p.address === `${name}/api`)?.description).toBe(description);
    expect(await project(`${name}/api`)).toMatchObject({ description, agent: 'codex', access: 'write' });
  });

  it('接続はあっても 90 秒応答がなければ「応答なし」で、ping が来れば戻る', async () => {
    const { name, client } = await hub.machine('app');
    await (await storage()).exec('UPDATE machines SET connected_at = ? WHERE name = ?', Date.now() - 91_000, name);
    expect((await machine(name))?.link).toBe('stale');

    await ping(client);
    expect((await machine(name))?.link).toBe('online');
  });

  it('置き換えと失効を履歴に残し、置き換えた古い接続で切断にしない', async () => {
    const { name, key, client } = await hub.machine('app');
    const second = await hub.open(key);
    expect(await client.closed).toBe(4000);
    await second.register(['app']);
    expect((await machine(name))?.link).toBe('online');
    expect(await history(name)).toEqual(['connected', 'replaced', 'connected']);

    await hub.admin(`/admin/api/machines/${name}/revoke`, {});
    expect(await second.closed).toBe(4001);
    expect(await history(name)).toEqual(['revoked', 'connected', 'replaced', 'connected']);
    expect(await machine(name)).toBeUndefined();
  });

  it('不正なフレームで閉じた接続は切断にする', async () => {
    const { name, client } = await hub.machine('app');
    client.socket.send('not json');
    await client.closed;
    expect(await history(name)).toEqual(['disconnected', 'connected']);
    expect((await machine(name))?.link).toBe('offline');
  });

  it('履歴は機械ごとに新しい 100 件を残す', async () => {
    const noisy = await hub.addMachine();
    const quiet = await hub.addMachine();
    const db = await storage();
    const add = "INSERT INTO connection_events (machine, kind, at) VALUES (?, 'disconnected', 0)";
    await db.exec(add, quiet.name);
    for (let i = 0; i < 100; i++) await db.exec(add, noisy.name);
    await hub.open(noisy.key);
    const count = 'SELECT COUNT(*) AS n FROM connection_events WHERE machine = ?';
    expect(await db.exec(count, noisy.name)).toEqual([{ n: 100 }]);
    expect(await db.exec(count, quiet.name)).toEqual([{ n: 1 }]);
  });
});
