import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KEY_PREFIX, LIMITS, SUBPROTOCOL } from '../../shared/protocol.ts';
import { type Client, TestHub } from './support.ts';

let hub: TestHub;
beforeAll(async () => {
  hub = await TestHub.start();
});
afterAll(async () => {
  await hub.close();
});

/** 依頼を送る機械 `a`（`app`）と、受ける機械 `b`（`lib`） */
async function pair() {
  const a = await hub.machine('app');
  const b = await hub.machine('lib');
  return { a, b, lib: `${b.name}/lib`, app: `${a.name}/app` };
}

/** 同じキーでつなぎ直す */
async function reconnect(machine: { key: string; client: Client }): Promise<Client> {
  await machine.client.disconnect();
  return hub.open(machine.key);
}

describe('接続の認証', () => {
  it('キーなし・誤ったキー・サブプロトコルなしは 401', async () => {
    const { key } = await hub.addMachine();
    const offers = [[], [SUBPROTOCOL], [SUBPROTOCOL, `${KEY_PREFIX}wrong`], [`${KEY_PREFIX}${key}`]];
    for (const protocols of offers) {
      await expect(hub.connect(protocols).opened).rejects.toThrow('401');
    }
    const client = await hub.open(key);
    expect(client.socket.protocol).toBe(SUBPROTOCOL);
  });

  it('失効した機械は接続を閉じられ、つなぎ直せない', async () => {
    const { name, key, client } = await hub.machine('app');
    expect((await hub.admin(`/admin/api/machines/${name}/revoke`, {})).status).toBe(200);
    expect(await client.closed).toBe(4001);
    await expect(hub.open(key)).rejects.toThrow('401');
  });

  it('入れ替えの次のキーは、使われた時点で有効になり、前のキーを無効にする', async () => {
    const { key, client } = await hub.machine('app');
    const next = 'next-key-0123456789-abcdefghijklmnopqrstuvwxyz';
    const hash = Array.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(next))),
      (b) => b.toString(16).padStart(2, '0'),
    ).join('');
    client.send({ type: 'rotate', hash });
    await client.expect('rotated');
    // 次のキーが使われるまでは、いまのキーでつなぎ直せる（常駐が保存の途中で止まっても締め出さない）
    const again = await hub.open(key);
    await again.register(['app']);
    await hub.open(next);
    expect(await again.closed).toBe(4000);
    await expect(hub.open(key)).rejects.toThrow('401');
  });

  it('キーの入れ替えの間隔は端末ごとに決め、接続したときと、変えたときに伝える', async () => {
    const { name, key, client } = await hub.machine('app');
    await hub.admin(`/admin/api/machines/${name}/rotation`, { days: '90' });
    expect(await client.expect('policy')).toMatchObject({ rotateDays: 90 });
    expect((await hub.admin(`/admin/api/machines/${name}/rotation`, { days: '-1' })).status).toBe(400);
    const again = await hub.open(key);
    again.send({ type: 'register', version: '0.1.0', projects: [], active: [] });
    expect(await again.expect('welcome')).toMatchObject({ rotateDays: 90 });
  });

  it('同じ機械の新しい接続は、古い接続を 4000 で閉じ、配達を引き継ぐ', async () => {
    const { a, b, lib } = await pair();
    const second = await hub.open(b.key);
    expect(await b.client.closed).toBe(4000);
    await second.register(['lib']);
    const id = await a.client.request('@cli', lib);
    expect((await second.delivered()).id).toBe(id);
  });
});

describe('依頼と返信', () => {
  it('依頼を配り、done で返信を作って送り主に配る', async () => {
    const { a, b, lib } = await pair();
    const peer = (await a.client.peers()).find((p) => p.address === lib);
    expect(peer).toEqual({ address: lib, agent: 'claude', access: 'read', description: '', online: true });

    const id = await a.client.request('@cli', lib, 'question');
    expect(await b.client.delivered()).toMatchObject({
      id,
      kind: 'request',
      from: `${a.name}/@cli`,
      to: lib,
      replyTo: null,
      body: 'question',
      hop: 0,
    });
    b.client.send({ type: 'start', id });
    await b.client.done(id, true, 'answer');

    const reply = await a.client.delivered();
    expect(reply).toMatchObject({
      kind: 'reply',
      from: lib,
      to: `${a.name}/@cli`,
      replyTo: id,
      ok: true,
      body: 'answer',
      hop: 0,
    });
    // 返信への done は、さらに返信を作らない
    await a.client.done(reply.id);
    await a.client.peers();
    await b.client.peers();
  });

  it('接続していない宛先の依頼は保管し、register で作成順に配る', async () => {
    const { a, b, lib } = await pair();
    await b.client.disconnect();
    expect((await a.client.peers()).find((p) => p.address === lib)?.online).toBe(false);
    const first = await a.client.request('@cli', lib, '1');
    const second = await a.client.request('@cli', lib, '2');

    const client = await hub.open(b.key);
    await client.register(['lib']);
    expect((await client.delivered()).id).toBe(first);
    expect((await client.delivered()).id).toBe(second);
    await client.peers();
  });

  it('つなぎ直すと、active にある処理中は配り直さず、ない処理中は失敗にし、保管中は配り直す', async () => {
    const { a, b, lib } = await pair();
    const kept = await a.client.request('@cli', lib);
    const lost = await a.client.request('@cli', lib);
    const waiting = await a.client.request('@cli', lib);
    for (let i = 0; i < 3; i++) await b.client.delivered();
    b.client.send({ type: 'start', id: kept });
    b.client.send({ type: 'start', id: lost });
    await b.client.peers();

    const client = await reconnect(b);
    await client.register(['lib'], [kept]);
    expect((await client.delivered()).id).toBe(waiting);
    await client.peers();
    expect(await a.client.delivered()).toMatchObject({ replyTo: lost, ok: false });
    await a.client.peers();

    // 持っていた依頼は、そのまま終われる
    await client.done(kept, true, 'late');
    expect(await a.client.delivered()).toMatchObject({ replyTo: kept, ok: true, body: 'late' });
  });

  it('宛先のプロジェクトが登録から消えた依頼は、失敗の返信にする', async () => {
    const a = await hub.machine('app');
    const b = await hub.machine('lib', 'old');
    await b.client.disconnect();
    const id = await a.client.request('@cli', `${b.name}/old`);

    const client = await hub.open(b.key);
    await client.register(['lib']);
    await client.peers();
    expect(await a.client.delivered()).toMatchObject({ replyTo: id, ok: false });
  });

  it('送り主のプロジェクトが登録から消えたら、返信は配らない', async () => {
    const { a, b, lib } = await pair();
    await a.client.request('@cli', `${a.name}/app`);
    const cause = (await a.client.delivered()).id;
    const id = await a.client.request('app', lib, 'question', cause);
    await b.client.delivered();
    await a.client.register([]);
    expect(await a.client.delivered()).toMatchObject({ replyTo: cause, ok: false });
    await b.client.done(id, true, 'answer');
    await a.client.peers();
  });

  it('done は何度受けても返信を 1 つだけ作り、他の機械からの done は無視する', async () => {
    const { a, b, lib } = await pair();
    const other = await hub.machine('x');
    const id = await a.client.request('@cli', lib);
    await b.client.delivered();

    await other.client.done(id, false, 'forged');
    await a.client.peers();

    await b.client.done(id, true, 'answer');
    await b.client.done(id, true, 'answer');
    await b.client.done('unknown-id');
    expect(await a.client.delivered()).toMatchObject({ replyTo: id, ok: true, body: 'answer' });
    await a.client.peers();
  });
});

describe('送信の上限', () => {
  it('自分宛て・未登録の宛先・未登録の送り主・cause の誤り・大きすぎる本文を断る', async () => {
    const { a, b, lib, app } = await pair();
    expect(await a.client.rejected('@cli', `${a.name}/@cli`)).toBe('self_send');
    expect(await a.client.rejected('app', app)).toBe('self_send');
    expect(await a.client.rejected('@cli', 'nobody/lib')).toBe('unknown_peer');
    expect(await a.client.rejected('@cli', `${b.name}/nothing`)).toBe('unknown_peer');
    expect(await a.client.rejected('@cli', `${b.name}/@cli`)).toBe('unknown_peer');
    expect(await a.client.rejected('@cli', 'not-an-address')).toBe('unknown_peer');
    // 送り主の機械はキーで決まるので、他の機械のプロジェクト名は名乗れない
    expect(await a.client.rejected('lib', lib)).toBe('unknown_project');

    expect(await a.client.rejected('app', lib)).toBe('bad_cause');
    expect(await a.client.rejected('app', lib, 'hi', 'no-such-message')).toBe('bad_cause');
    const toLib = await a.client.request('@cli', lib);
    await b.client.delivered();
    expect(await a.client.rejected('app', lib, 'hi', toLib)).toBe('bad_cause');
    expect(await a.client.rejected('@cli', lib, 'hi', toLib)).toBe('bad_cause');

    // 上限はバイト数（'あ' は 3 バイト）
    const limit = 'あ'.repeat(Math.floor(LIMITS.body / 3)) + 'a'.repeat(LIMITS.body % 3);
    expect(await a.client.rejected('@cli', lib, `${limit}a`)).toBe('too_large');
    const id = await a.client.request('@cli', lib, limit);
    expect((await b.client.delivered()).id).toBe(id);
  });

  it('深さは 8 まで', async () => {
    const { a, b, lib, app } = await pair();
    let cause = await a.client.request('@cli', lib);
    await b.client.delivered();
    const sides = [
      { client: b.client, project: 'lib', to: app, peer: a.client },
      { client: a.client, project: 'app', to: lib, peer: b.client },
    ] as const;
    for (let hop = 1; hop <= LIMITS.hop; hop++) {
      const side = sides[hop % 2 === 1 ? 0 : 1];
      cause = await side.client.request(side.project, side.to, 'next', cause);
      expect(await side.peer.delivered()).toMatchObject({ id: cause, hop });
    }
    // 深さ 8 の受け手は b
    expect(await b.client.rejected('lib', app, 'too deep', cause)).toBe('hop_limit');
  });

  it('1 つの連鎖の依頼は 20 件まで', async () => {
    const { a, b, lib, app } = await pair();
    const root = await a.client.request('@cli', lib);
    await b.client.delivered();
    for (let i = 1; i < LIMITS.chain; i++) {
      await b.client.request('lib', app, `${i}`, root);
      await a.client.delivered();
    }
    expect(await b.client.rejected('lib', app, 'one too many', root)).toBe('chain_limit');
    // CLI からの送信は新しい連鎖
    await a.client.request('@cli', lib);
  });

  it('宛先の未完了は 100 件まで', async () => {
    const { a, b, lib } = await pair();
    const first = await a.client.request('@cli', lib);
    await b.client.delivered();
    for (let i = 1; i < LIMITS.pending; i++) {
      await a.client.request('@cli', lib);
      await b.client.delivered();
    }
    expect(await a.client.rejected('@cli', lib)).toBe('busy');
    await b.client.done(first);
    await a.client.delivered();
    await a.client.request('@cli', lib);
  });
});

describe('フレーム', () => {
  it('上限の本文が全部制御文字でも、依頼も返信も届く', async () => {
    const { a, b, lib } = await pair();
    // JSON では 1 バイトが `\\u0001` の 6 文字になる
    const body = '\u0001'.repeat(LIMITS.body);
    const id = await a.client.request('@cli', lib, body);
    expect((await b.client.delivered()).body).toBe(body);
    await b.client.done(id, true, body);
    expect((await a.client.delivered()).body).toBe(body);
  });

  it('ping には pong を返す', async () => {
    const { client } = await hub.machine('app');
    const pong = Promise.withResolvers<string>();
    client.socket.once('message', (data) => pong.resolve(String(data)));
    client.socket.send('ping');
    expect(await pong.promise).toBe('pong');
  });

  it('不正なフレームは 4002 で閉じる', async () => {
    for (const data of ['{"type":"nope"}', 'not json', Buffer.from('{"type":"peers","ref":"r"}')]) {
      const { client } = await hub.machine('app');
      client.socket.send(data);
      expect((await client.expect('error')).code).toBe('bad_frame');
      expect(await client.closed).toBe(4002);
    }
  });
});
