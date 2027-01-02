// 会話の画面からの指示：配達と回答、添える履歴、複数の宛先、セッションの名前
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LIMITS, OWNER, utf8Length } from '../../shared/protocol.ts';
import { grouped } from '../src/app/components/chat/grouping.ts';
import { titleFrom } from '../src/chat.ts';
import type { MessageSummary } from '../src/store-types.ts';
import { api, bodies, chatHelpers, next } from './chat-support.ts';
import { TestHub } from './support.ts';

let hub: TestHub;
beforeAll(async () => {
  hub = await TestHub.start();
});
afterAll(async () => {
  await hub.close();
});

const { session, room, say, open, live, allow } = chatHelpers(() => hub);

describe('画面からの指示', () => {
  it('@owner の依頼として宛先だけに配り、回答は配らずに画面に残す', async () => {
    const { a, b, lib, path, id } = await room();
    await say(path, lib, 'please\r\ncheck');
    const { message, history } = await next(b.client);
    expect(message).toMatchObject({
      kind: 'request',
      from: OWNER,
      to: lib,
      body: 'please\ncheck',
      hop: 0,
      session: id,
    });
    expect(history).toEqual([]);
    await a.client.peers();

    b.client.send({ type: 'start', id: message.id });
    await b.client.done(message.id, true, 'all good');
    expect(bodies(await live(path))).toEqual(['please\ncheck', 'all good']);
    // 回答はどの端末にも配らない
    await a.client.peers();
    await b.client.peers();
  });

  it('指示から始まる依頼と返信は同じセッションになり、返信を受けた側の回答は発言として残る', async () => {
    const { a, b, app, lib, path, id } = await room();
    await allow(path);
    await say(path, app, 'ask lib');
    const instruction = await a.client.delivered();
    const asked = await a.client.request('app', lib, 'question', instruction.id);
    const question = await b.client.delivered();
    expect(question).toMatchObject({ id: asked, session: id, hop: 1 });
    await b.client.done(question.id, true, 'answer');

    const reply = await a.client.delivered();
    expect(reply).toMatchObject({ kind: 'reply', session: id, body: 'answer' });
    await a.client.done(reply.id, true, 'noted');
    // done-ok を受け損ねた再送で、発言を増やさない
    await a.client.done(reply.id, true, 'noted');
    expect(bodies(await live(path))).toEqual(['ask lib', 'question', 'answer', 'noted']);
    await a.client.peers();
    await b.client.peers();
  });

  it('返信を受けた側の回答が大きすぎれば受け付けず、空なら何も残さない', async () => {
    const { a, b, app, lib, path } = await room();
    await allow(path);
    await say(path, app, 'ask lib');
    const instruction = await a.client.delivered();
    await a.client.request('app', lib, 'question', instruction.id);
    await b.client.done((await b.client.delivered()).id, true, 'answer');
    const reply = await a.client.delivered();

    a.client.send({ type: 'done', id: reply.id, ok: true, body: 'x'.repeat(LIMITS.body + 1), files: [] });
    expect((await a.client.expect('error')).code).toBe('too_large');
    await a.client.done(reply.id, true, '');
    expect(bodies(await live(path))).toEqual(['ask lib', 'question', 'answer']);
  });
});

describe('履歴', () => {
  it('宛先が送っても受けてもいない発言を、古い順に添える。つなぎ直した再配達でも同じ', async () => {
    const { a, b, app, lib, path } = await room();
    await say(path, lib, 'for lib');
    await b.client.done((await b.client.delivered()).id, true, 'lib says');
    await say(path, app, 'for app');
    await a.client.done((await a.client.delivered()).id, true, 'app says');

    await a.client.disconnect();
    await say(path, app, 'again');
    const expected = [
      { from: OWNER, to: lib, body: 'for lib' },
      { from: lib, to: OWNER, body: 'lib says' },
    ];
    for (let connection = 0; connection < 2; connection++) {
      const client = await hub.open(a.key);
      await client.register(['app']);
      const delivered = await next(client);
      expect(delivered.message.body).toBe('again');
      expect(delivered.history).toEqual(expected);
      await client.disconnect();
    }
  });

  it('新しいものから 20 件まで', async () => {
    const { a, app, lib, path } = await room();
    for (let i = 1; i <= LIMITS.historyItems + 2; i++) await say(path, lib, `m${i}`);
    await say(path, app, 'now');
    const { history } = await next(a.client);
    expect(history.map((h) => h.body)).toEqual(Array.from({ length: LIMITS.historyItems }, (_, i) => `m${i + 3}`));
  });

  it('本文の合計は 8KB までで、超える発言は文字の途中で切らずに縮める', async () => {
    const { a, app, lib, path } = await room();
    await say(path, lib, 'dropped');
    await say(path, lib, 'あ'.repeat(2000));
    await say(path, lib, 'い'.repeat(2000));
    await say(path, app, 'now');
    const { history } = await next(a.client);
    expect(history).toHaveLength(2);
    expect(history[0]?.body).toMatch(/^あ+…$/);
    expect(history[1]?.body).toBe('い'.repeat(2000));
    const total = history.reduce((sum, h) => sum + utf8Length(h.body), 0);
    expect(total).toBeLessThanOrEqual(LIMITS.history);
  });

  it('別のセッションの発言は、履歴にも画面にも混ざらない', async () => {
    const { a, app, lib, ws, path } = await room();
    const other = await session(ws, 'other');
    await say(path, lib, 'first topic');
    await say(other.path, lib, 'second topic');
    await say(other.path, app, 'now');
    const { history, message } = await next(a.client);
    expect(message.session).toBe(other.id);
    expect(history.map((h) => h.body)).toEqual(['second topic']);
    expect(bodies(await live(path))).toEqual(['first topic']);
  });

  it('端末から始めた依頼にはセッションも履歴もなく、返信の done は何も残さない', async () => {
    const { a, b, lib, path } = await room();
    await say(path, lib, 'unrelated');
    await b.client.delivered();
    await a.client.request('@cli', lib, 'from terminal');
    const request = await next(b.client);
    expect(request.message.session).toBeNull();
    expect(request.history).toEqual([]);
    await b.client.done(request.message.id, true, 'answer');
    const reply = await a.client.delivered();
    await a.client.done(reply.id, true, 'ignored');
    // この端末から `@owner` 宛ての発言が増えていない
    const res = await hub.admin('/admin/api/messages');
    const { messages } = (await res.json()) as { messages: MessageSummary[] };
    const parties = messages.map((m) => [m.from, m.to]);
    expect(parties).toContainEqual([`${a.name}/@cli`, lib]);
    expect(parties).not.toContainEqual([`${a.name}/@cli`, OWNER]);
    expect(bodies(await live(path))).toEqual(['unrelated']);
  });
});

describe('複数の宛先', () => {
  const toBoth = (path: string, a: string, b: string, body: string) =>
    hub.admin(api(path), [
      ['to', a],
      ['to', b],
      ['body', body],
    ]);

  it('宛先ごとに配り、ほかの宛先を知らせ、画面では 1 つの発言にする', async () => {
    const { a, b, app, lib, path } = await room();
    await say(path, lib, 'earlier');
    await b.client.done((await b.client.delivered()).id, true, 'earlier answer');

    expect((await toBoth(path, app, lib, 'both of you')).status).toBe(200);
    const first = await next(a.client);
    const second = await next(b.client);
    expect([first.message.to, first.also]).toEqual([app, [lib]]);
    expect([second.message.to, second.also]).toEqual([lib, [app]]);
    // 同じ指示は、相手宛ての分も履歴に入れない
    expect(first.history.map((h) => h.body)).toEqual(['earlier', 'earlier answer']);
    expect(second.history).toEqual([]);

    const joined = grouped((await live(path)).thread.messages).filter(([m]) => m.body === 'both of you');
    expect(joined.map((group) => group.map((m) => m.toLabel))).toEqual([[app, lib]]);
    await a.client.done(first.message.id, true, '');
    await b.client.done(second.message.id, true, '');
  });

  it('1 つでも送れない宛先があれば、どれも送らない。同じ宛先の重ね書きは 1 件', async () => {
    const { b, lib, path } = await room();
    const outsider = await hub.machine('out');
    expect((await toBoth(path, lib, `${outsider.name}/out`, 'not-sent')).status).toBe(400);
    expect((await hub.admin(api(path), [['body', 'nobody']])).status).toBe(400);
    await b.client.peers();
    expect(bodies(await live(path))).toEqual([]);

    expect((await toBoth(path, lib, lib, 'once')).status).toBe(200);
    const delivered = await next(b.client);
    expect(delivered.also).toEqual([]);
    await b.client.peers();
    await b.client.done(delivered.message.id, true, '');
  });
});

describe('セッションの名前', () => {
  const heading = async (path: string) => {
    const { current } = await open(path);
    return current?.thread?.session.title ?? current?.workspace.name;
  };

  it('名前なしで作ると、最初の指示から付き、後から変えられる', async () => {
    const { b, lib, ws } = await room();
    const create = async () => ((await (await hub.admin(api(ws), {})).json()) as { to: string }).to;
    const path = await create();
    expect(await heading(path)).toBe('新しいセッション');
    // 何も送らないうちは、作り直しても増えない
    expect(await create()).toBe(path);

    await say(path, lib, `## @${lib} 返金の不具合を直して。テストも足して`);
    await b.client.delivered();
    expect(await heading(path)).toBe('返金の不具合を直して');
    await say(path, lib, '別の指示');
    await b.client.delivered();
    expect(await heading(path)).toBe('返金の不具合を直して');
    expect(await create()).not.toBe(path);

    expect((await hub.admin(`${api(path)}/title`, { name: '返金 v2' })).status).toBe(200);
    expect(await heading(path)).toBe('返金 v2');
    expect((await hub.admin(`${api(path)}/title`, { name: '  ' })).status).toBe(400);
    expect((await hub.admin(`${api(ws)}/title`, { name: '決済' })).status).toBe(200);
    expect(await heading(ws)).toBe('決済');
    expect((await hub.admin(`${api(ws)}/nothing/title`, { name: 'x' })).status).toBe(404);
  });

  it('本文から名前を作る', () => {
    expect(titleFrom('@mac-mini/video 、PV を作って。尺は 15 秒')).toBe('PV を作って');
    expect(titleFrom('```ts\nconst a = 1\n```\n- Fix config.ts parsing. Then test')).toBe('Fix config.ts parsing');
    expect(titleFrom('あ'.repeat(40))).toBe(`${'あ'.repeat(30)}…`);
    expect(titleFrom('@a/web @a/api')).toBe('');
  });
});
