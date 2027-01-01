import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type Client, TestHub } from './support.ts';

let hub: TestHub;
beforeAll(async () => {
  hub = await TestHub.start();
});
afterAll(async () => {
  await hub.close();
});

/** 概要の 1 つの節の表を、行ごとの文字にする */
async function table(heading: string): Promise<string[]> {
  const page = await (await hub.admin('/admin')).text();
  // 見出しには件数の札が付くことがある
  const title = new RegExp(`<h2>${heading}(<span class="count">\\d+</span>)?</h2>`);
  const section = page.split('<section>').find((s) => title.test(s)) ?? '';
  return (section.match(/<tr[ >].*?<\/tr>/gs) ?? []).map((row) =>
    row
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

const row = async (heading: string, first: string): Promise<string> =>
  (await table(heading)).find((r) => r.startsWith(`${first} `)) ?? '';

/** 新しい順の、この端末の出来事。行は「月/日 時刻 端末 出来事」 */
const history = async (name: string): Promise<string[]> =>
  (await table('接続の履歴'))
    .map((r) => r.split(' '))
    .filter((cells) => cells[2] === name)
    .map((cells) => cells[3] ?? '');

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
    const detail = async () => (await hub.admin(`/admin/projects/${address}`)).text();
    expect(await detail()).toContain('どのワークスペースにも参加していません');
    expect((await hub.admin(`/admin/projects/${name}/none`)).status).toBe(404);

    const workspace = (await hub.admin('/admin/chat', { name: '詳細の確認' })).headers.get('Location') ?? '';
    await hub.admin(`${workspace}/members`, { member: address });
    // 返信が同じ接続に戻らないよう、別の端末から頼む
    const other = await hub.machine();
    const failing = await other.client.request('@cli', address, '<img src=x> 失敗する依頼');
    await client.delivered();
    await client.done(failing, false, 'no');
    await other.client.delivered();
    await other.client.request('@cli', address, '待っている依頼');

    const page = await detail();
    expect(page).toContain(`href="${workspace}">詳細の確認</a>`);
    expect(page).toContain('&lt;img src=x&gt; 失敗する依頼');
    expect(page).not.toContain('<img src=x>');
    const recent = page.split('<h3>最近の依頼</h3>')[1] ?? '';
    // 新しい順
    expect(recent.indexOf('待っている依頼')).toBeLessThan(recent.indexOf('失敗する依頼'));
    expect(recent).toContain('<span class="badge bad">失敗</span>');
  });

  it('接続中の版を出し、常駐を止めると切断になる', async () => {
    const { name, client } = await hub.machine('app');
    expect(await row('端末', name)).toContain('接続中');
    expect(await row('端末', name)).toContain('0.1.0');

    await client.disconnect();
    expect(await row('端末', name)).toContain('切断');
    expect(await row('端末', name)).not.toContain('接続中');
    expect(await history(name)).toEqual(['切断', '接続']);
  });

  it('close を送らずに落ちた常駐も切断になる', async () => {
    const { name, client } = await hub.machine('app');
    hub.server.clearLogs();
    client.socket.terminate();
    await vi.waitFor(async () => expect(await history(name)).toEqual(['切断', '接続']));
    expect(await row('端末', name)).not.toContain('接続中');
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
    expect(await row('プロジェクト', `${name}/app`)).toMatch(/処理中（1 分 \d+ 秒） 2 件/);
    expect(await row('プロジェクト', `${name}/web`)).toContain('待機 0 件 &lt;b&gt;起動できません&lt;/b&gt;');

    client.send({
      type: 'status',
      projects: [{ name: 'app', running: false, queued: 0, since: null, error: null, activity: null }],
    });
    await client.peers();
    expect(await row('プロジェクト', `${name}/app`)).toContain('待機 0 件');

    client.send({
      type: 'status',
      projects: [{ name: 'app', running: true, queued: 1, since, error: '失敗', activity: null }],
    });
    await client.peers();
    await client.disconnect();
    expect(await row('プロジェクト', `${name}/app`)).not.toMatch(/処理中|件|失敗/);

    // つなぎ直した直後は、前の接続の状態を引き継がない
    const again = await hub.open(key);
    await again.register(['app', 'web']);
    expect(await row('プロジェクト', `${name}/app`)).toContain('待機 0 件');
  });

  it('役割の説明を、宛先の一覧と概要に出す', async () => {
    const { name, client } = await hub.machine();
    const description = '<i>API の担当</i>';
    await client.register([{ name: 'api', agent: 'codex', access: 'write', description }]);
    expect((await client.peers()).find((p) => p.address === `${name}/api`)?.description).toBe(description);
    expect(await row('プロジェクト', `${name}/api`)).toContain('&lt;i&gt;API の担当&lt;/i&gt; codex 読み書き');
  });

  it('接続はあっても 90 秒応答がなければ「応答なし」で、ping が来れば戻る', async () => {
    const { name, client } = await hub.machine('app');
    await (await storage()).exec('UPDATE machines SET connected_at = ? WHERE name = ?', Date.now() - 91_000, name);
    expect(await row('端末', name)).toContain('応答なし');

    await ping(client);
    expect(await row('端末', name)).toContain('接続中');
    expect(await row('端末', name)).not.toContain('応答なし');
  });

  it('置き換えと失効を履歴に残し、置き換えた古い接続で切断にしない', async () => {
    const { name, key, client } = await hub.machine('app');
    const second = await hub.open(key);
    expect(await client.closed).toBe(4000);
    await second.register(['app']);
    expect(await row('端末', name)).toContain('接続中');
    expect(await history(name)).toEqual(['接続', '置き換え', '接続']);

    await hub.admin(`/admin/machines/${name}/revoke`, {});
    expect(await second.closed).toBe(4001);
    expect(await history(name)).toEqual(['失効', '接続', '置き換え', '接続']);
    expect(await row('端末', name)).toBe('');
  });

  it('不正なフレームで閉じた接続は切断にする', async () => {
    const { name, client } = await hub.machine('app');
    client.socket.send('not json');
    await client.closed;
    expect(await history(name)).toEqual(['切断', '接続']);
    expect(await row('端末', name)).not.toContain('接続中');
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

  it('概要だけを 10 秒ごとに読み直す（入力する画面は読み直さない）', async () => {
    const refresh = '<meta http-equiv="refresh" content="10"/>';
    expect(await (await hub.admin('/admin')).text()).toContain(refresh);
    expect(await (await hub.admin('/admin/machines')).text()).not.toContain('http-equiv="refresh"');
  });
});
