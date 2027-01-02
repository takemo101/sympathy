import { generateSignedCookie } from 'hono/cookie';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { KeyIssued, OverviewData } from '../src/api/machines.ts';
import type { MessageData, MessagesData } from '../src/api/messages.ts';
import { jst } from '../src/format.ts';
import { ADMIN_TOKEN, TestHub } from './support.ts';

let hub: TestHub;
beforeAll(async () => {
  hub = await TestHub.start();
});
afterAll(async () => {
  await hub.close();
});

async function pair() {
  const a = await hub.machine('app');
  const b = await hub.machine('lib');
  return { a, b, lib: `${b.name}/lib` };
}

const json = async <T>(path: string): Promise<T> => (await hub.admin(path)).json() as Promise<T>;
const overview = async () => (await json<OverviewData>('/admin/api')).overview;
const listed = async () => (await json<MessagesData>('/admin/api/messages')).messages.map((m) => m.id);

/** 別の接続元として送る（手元では CF-Connecting-IP をそのまま受ける） */
const loginFrom = (ip: string, token: string) =>
  hub.request('/admin/login', { form: { token }, headers: { 'CF-Connecting-IP': ip } });

describe('ログイン', () => {
  it('ログインしないと、どの画面も本文も見られず、操作もできない', async () => {
    const { a, b, lib } = await pair();
    const id = await a.client.request('@cli', lib, 'confidential-body');
    await b.client.delivered();
    const paths = [
      '/admin',
      '/admin/machines',
      '/admin/messages',
      `/admin/messages/${id}`,
      `/admin/machines/${b.name}`,
      `/admin/projects/${lib}`,
      `/admin/machines/${b.name}/revoke`,
    ];
    for (const path of paths) {
      const res = await hub.request(path);
      expect([path, res.status, res.headers.get('Location')]).toEqual([path, 303, '/admin/login']);
      expect(await res.text()).not.toContain('confidential-body');
      const value = await hub.request(path.replace('/admin', '/admin/api'));
      expect([path, value.status]).toEqual([path, 401]);
      expect(await value.text()).not.toContain('confidential-body');
    }
    await hub.request('/admin/api/machines', { form: { name: 'intruder' } });
    await hub.request(`/admin/api/machines/${b.name}/revoke`, { form: {} });
    await hub.request(`/admin/api/messages/${id}/delete`, { form: {} });
    const names = (await overview()).machines.map((m) => m.name);
    expect(names).not.toContain('intruder');
    expect(names).toContain(b.name);
    expect((await hub.admin(`/admin/api/messages/${id}`)).status).toBe(200);
  });

  it('署名が違う Cookie と、期限が切れた Cookie は通さない', async () => {
    const status = async (expiresAt: number, secret: string) => {
      const cookie = await generateSignedCookie('sympathy_admin', String(expiresAt), secret);
      return (await hub.request('/admin', { headers: { Cookie: cookie.split(';')[0] ?? '' } })).status;
    };
    const future = Date.now() + 60_000;
    expect(await status(future, ADMIN_TOKEN)).toBe(200);
    expect(await status(Date.now() - 1_000, ADMIN_TOKEN)).toBe(303);
    expect(await status(future, `${ADMIN_TOKEN}-old`)).toBe(303);
  });

  it('Cookie は HttpOnly・SameSite=Strict・12 時間で、https では __Host- と Secure が付く', async () => {
    const local = (await loginFrom('10.0.0.1', ADMIN_TOKEN)).headers.getSetCookie()[0] ?? '';
    for (const part of ['sympathy_admin=', 'HttpOnly', 'SameSite=Strict', 'Path=/', 'Max-Age=43200']) {
      expect(local).toContain(part);
    }
    // http の Cookie に Secure を付けると、手元の画面にログインできない
    expect(local).not.toContain('Secure');

    // `server.fetch` は http に直すので、Worker を直に呼んで https を見せる
    const worker = hub.server.getWorker();
    const res = await worker.fetch('https://hub.example/admin/login', {
      method: 'POST',
      redirect: 'manual',
      headers: { Origin: 'https://hub.example', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `token=${ADMIN_TOKEN}`,
    });
    const secure = res.headers.getSetCookie()[0] ?? '';
    expect(secure).toContain('__Host-sympathy_admin=');
    expect(secure).toContain('Secure');
    const page = await worker.fetch('https://hub.example/admin', {
      redirect: 'manual',
      headers: { Cookie: secure.split(';')[0] ?? '' },
    });
    expect(page.status).toBe(200);
  });

  it('誤ったトークンは接続元ごとに 5 回まで。超えたら正しいトークンも 429', async () => {
    for (let i = 0; i < 5; i++) expect((await loginFrom('10.0.0.2', 'wrong')).status).toBe(401);
    expect((await loginFrom('10.0.0.2', 'wrong')).status).toBe(429);
    const blocked = await loginFrom('10.0.0.2', ADMIN_TOKEN);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.getSetCookie()).toEqual([]);
    expect((await loginFrom('10.0.0.3', ADMIN_TOKEN)).status).toBe(303);
  });

  it('ログアウトは、http と https のどちらの Cookie も消す', async () => {
    const cleared = async (origin: string) => {
      const res = await hub.server.getWorker().fetch(`${origin}/admin/logout`, {
        method: 'POST',
        redirect: 'manual',
        headers: { Origin: origin },
      });
      expect(res.headers.get('Location')).toBe('/admin/login');
      return res.headers.getSetCookie()[0] ?? '';
    };
    const local = await cleared('http://hub.example');
    expect(local).toMatch(/^sympathy_admin=;.*Max-Age=0/);
    expect(local).not.toContain('Secure');
    const secure = await cleared('https://hub.example');
    expect(secure).toMatch(/^__Host-sympathy_admin=;.*Max-Age=0/);
    expect(secure).toContain('Secure');
  });

  it('別の Origin と Origin なしの POST を断る', async () => {
    const { a, b, lib } = await pair();
    const id = await a.client.request('@cli', lib);
    await b.client.delivered();
    const cookie = await hub.login();
    const posts: [string, Record<string, string>][] = [
      ['/admin/login', { token: ADMIN_TOKEN }],
      ['/admin/api/machines', { name: 'forged' }],
      [`/admin/api/machines/${b.name}/revoke`, {}],
      [`/admin/api/messages/${id}/delete`, {}],
      ['/admin/logout', {}],
    ];
    for (const [path, form] of posts) {
      for (const origin of ['https://evil.example', 'null', '']) {
        const res = await hub.request(path, { form, headers: { Cookie: cookie, Origin: origin } });
        expect([path, origin, res.status]).toEqual([path, origin, 403]);
        expect(res.headers.getSetCookie()).toEqual([]);
      }
    }
    expect((await overview()).machines.map((m) => m.name)).not.toContain('forged');
    expect((await hub.admin(`/admin/api/messages/${id}`)).status).toBe(200);
    await b.client.peers();
  });

  it('どの応答も、キャッシュと埋め込みとスクリプトを禁じる', async () => {
    const responses = [
      await hub.request('/admin/login'),
      await hub.request('/admin'),
      await hub.admin('/admin'),
      await hub.admin('/admin/messages'),
      await hub.admin('/admin/nothing'),
      await hub.admin('/admin/api'),
    ];
    for (const res of responses) {
      const csp = res.headers.get('Content-Security-Policy') ?? '';
      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain("frame-ancestors 'none'");
      // `'unsafe-inline'` は図（Mermaid）の `style-src` だけ（ADR-0037）
      expect(csp).toContain("script-src 'self';");
      expect(csp).not.toContain('unsafe-eval');
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(res.headers.get('X-Frame-Options')).toBe('DENY');
      expect(res.headers.get('Referrer-Policy')).toBe('same-origin');
    }
  });

  it('ADMIN_TOKEN が 32 文字に満たなければ 503', async () => {
    const short = 'x'.repeat(31);
    const weak = await TestHub.start(short);
    try {
      expect((await weak.request('/admin')).status).toBe(503);
      const res = await weak.request('/admin/login', { form: { token: short } });
      expect(res.status).toBe(503);
      expect(res.headers.getSetCookie()).toEqual([]);
      expect((await weak.request('/health')).status).toBe(200);
    } finally {
      await weak.close();
    }
  });
});

describe('管理の操作', () => {
  it('機械のキーは追加の応答にだけ出し、保存はハッシュにする', async () => {
    const { name, key } = await hub.addMachine();
    expect(JSON.stringify(await overview())).not.toContain(key);
    const storage = await hub.server.getWorker().getDurableObjectStorage('HUB', { name: 'hub' });
    expect(JSON.stringify(await storage.exec('SELECT * FROM machines'))).not.toContain(key);
    // 同じ名前で追加し直しても、キーは差し替わらない
    const again = await hub.admin('/admin/api/machines', { name });
    expect([again.status, await again.json()]).toEqual([
      409,
      { error: `名前 ${name} は使えません。別の名前にしてください。` },
    ]);
    await hub.open(key);
    const bad = await hub.admin('/admin/api/machines', { name: 'Bad Name' });
    expect([bad.status, await bad.json()]).toEqual([
      400,
      { error: '名前は半角の英小文字・数字・_・-（32 文字まで）にしてください。' },
    ]);
  });

  it('本文は、書かれたまま値として返す（画面が文字として描く）', async () => {
    const { a, lib } = await pair();
    const id = await a.client.request('@cli', lib, '<script>alert("x")</script>');
    const res = await hub.admin(`/admin/api/messages/${id}`);
    expect(res.headers.get('Content-Type')).toContain('application/json');
    expect(((await res.json()) as MessageData).message.body).toBe('<script>alert("x")</script>');
  });

  it('保管中の依頼を削除すると、配られない', async () => {
    const { a, b, lib } = await pair();
    await b.client.disconnect();
    const id = await a.client.request('@cli', lib);
    expect(await listed()).toContain(id);
    expect((await hub.admin(`/admin/api/messages/${id}/delete`, {})).status).toBe(200);
    expect((await hub.admin(`/admin/api/messages/${id}`)).status).toBe(404);
    const client = await hub.open(b.key);
    await client.register(['lib']);
    await client.peers();
  });

  it('失効すると、その機械宛ての未完了の依頼は失敗の返信になり、同じ名前の機械に引き継がない', async () => {
    const { a, b, lib } = await pair();
    const running = await a.client.request('@cli', lib);
    const queued = await a.client.request('@cli', lib);
    await b.client.delivered();
    await b.client.delivered();
    b.client.send({ type: 'start', id: running });
    // b から a への依頼は、失効の後に終わる
    await b.client.request('@cli', `${a.name}/app`);
    const fromRevoked = (await a.client.delivered()).id;

    // 確認の画面を開くだけでは失効しない
    expect((await hub.admin(`/admin/api/machines/${b.name}`)).status).toBe(200);
    expect((await hub.admin(`/admin/api/machines/no-such-machine`)).status).toBe(404);
    expect((await hub.admin(`/admin/api/machines/no-such-machine/revoke`)).status).toBe(404);
    expect((await hub.admin(`/admin/api/machines/${b.name}/revoke`)).status).toBe(200);
    await b.client.peers();

    expect((await hub.admin(`/admin/api/machines/${b.name}/revoke`, {})).status).toBe(200);
    expect(await b.client.closed).toBe(4001);
    expect(await a.client.expect('cancel')).toEqual({ type: 'cancel', id: fromRevoked });
    for (const id of [running, queued]) {
      expect(await a.client.delivered()).toMatchObject({ replyTo: id, ok: false });
    }
    expect((await a.client.peers()).map((p) => p.address)).not.toContain(lib);
    await a.client.done(fromRevoked, true, 'for the old machine');

    const again = await hub.admin('/admin/api/machines', { name: b.name });
    const { key } = (await again.json()) as KeyIssued;
    const client = await hub.open(key);
    await client.register(['lib']);
    await client.peers();
  });

  it('失効した機械が送った未完了の依頼は、処理中でも取り消し、返信を作らない', async () => {
    const { a, b, lib } = await pair();
    const running = await a.client.request('@cli', lib);
    const waiting = await a.client.request('@cli', lib);
    await b.client.delivered();
    await b.client.delivered();
    b.client.send({ type: 'start', id: running });
    await b.client.peers();

    await hub.admin(`/admin/api/machines/${a.name}/revoke`, {});
    const cancelled = [(await b.client.expect('cancel')).id, (await b.client.expect('cancel')).id];
    expect(cancelled.sort()).toEqual([running, waiting].sort());
    for (const id of cancelled) expect((await hub.admin(`/admin/api/messages/${id}`)).status).toBe(404);

    // 同じ名前で追加し直した機械に、前の機械の依頼の結果は渡らない
    const again = await hub.admin('/admin/api/machines', { name: a.name });
    const { key } = (await again.json()) as KeyIssued;
    const successor = await hub.open(key);
    await successor.register(['app']);
    await b.client.done(running, true, 'for the revoked machine');
    await successor.peers();
  });

  it('接続中の宛先の依頼を削除すると cancel を送る。完了した依頼では送らない', async () => {
    const { a, b, lib } = await pair();
    const finished = await a.client.request('@cli', lib);
    const running = await a.client.request('@cli', lib);
    await b.client.delivered();
    await b.client.delivered();
    await b.client.done(finished);
    b.client.send({ type: 'start', id: running });
    await b.client.peers();

    await hub.admin(`/admin/api/messages/${finished}/delete`, {});
    await b.client.peers();
    await hub.admin(`/admin/api/messages/${running}/delete`, {});
    expect((await b.client.expect('cancel')).id).toBe(running);
  });

  it('切れている間に消した依頼と、もう終わった依頼は、register の active に挙がれば cancel する', async () => {
    const { a, b, lib } = await pair();
    const deleted = await a.client.request('@cli', lib);
    const kept = await a.client.request('@cli', lib);
    const finished = await a.client.request('@cli', lib);
    for (let i = 0; i < 3; i++) await b.client.delivered();
    b.client.send({ type: 'start', id: kept });
    await b.client.done(finished);
    await b.client.disconnect();
    await hub.admin(`/admin/api/messages/${deleted}/delete`, {});

    const client = await hub.open(b.key);
    // `finished` は done-ok を受け損ねた扱いで、まだ持っている
    await client.register(['lib'], [deleted, kept, finished]);
    expect((await client.expect('cancel')).id).toBe(deleted);
    // 済んだものも常駐が持つ必要はない。処理中の `kept` は残す
    expect((await client.expect('cancel')).id).toBe(finished);
    await client.peers();
  });

  it('時刻は日本時間で表示する', () => {
    expect(jst(Date.UTC(2026, 0, 1, 20, 30, 5))).toBe('2026-01-02 05:30:05');
  });

  it('done になって 30 日を過ぎたメッセージは消し、未完了は残す', async () => {
    const { a, b, lib } = await pair();
    const old = await a.client.request('@cli', lib);
    const recent = await a.client.request('@cli', lib);
    const pending = await a.client.request('@cli', lib);
    for (let i = 0; i < 3; i++) await b.client.delivered();
    await b.client.done(old);
    await b.client.done(recent);

    const storage = await hub.server.getWorker().getDurableObjectStorage('HUB', { name: 'hub' });
    const day = 24 * 60 * 60 * 1000;
    await storage.exec('UPDATE messages SET done_at = ? WHERE id = ?', Date.now() - 31 * day, old);
    await storage.exec('UPDATE messages SET done_at = ? WHERE id = ?', Date.now() - 29 * day, recent);
    await storage.exec('UPDATE messages SET created_at = ? WHERE id = ?', Date.now() - 31 * day, pending);

    const list = await listed();
    expect(list).not.toContain(old);
    expect(list).toContain(recent);
    expect(list).toContain(pending);

    // セッションの発言は、古くても残す
    await storage.exec(
      'UPDATE messages SET done_at = ?, session = ? WHERE id = ?',
      Date.now() - 31 * day,
      'session-1',
      recent,
    );
    expect(await listed()).toContain(recent);
  });
});
