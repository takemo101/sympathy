import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LIMITS, OWNER, utf8Length } from '../../shared/protocol.ts';
import { titleFrom } from '../src/chat.ts';
import { type Client, TestHub } from './support.ts';

let hub: TestHub;
beforeAll(async () => {
  hub = await TestHub.start();
});
afterAll(async () => {
  await hub.close();
});

/** ワークスペースの画面の path */
async function workspace(members: string[], name = 'ws'): Promise<string> {
  const path = (await hub.admin('/admin/chat', { name })).headers.get('Location') ?? '';
  const res = await hub.admin(
    `${path}/members`,
    members.map((m): [string, string] => ['member', m]),
  );
  if (res.status !== 303) throw new Error(`set members failed: ${res.status}`);
  return path;
}

/** セッションの画面の path と id */
async function session(workspacePath: string, title = 'topic') {
  const path = (await hub.admin(workspacePath, { title })).headers.get('Location') ?? '';
  return { path, id: path.split('/').at(-1) ?? '' };
}

/** 参加者が `app` と `lib` の 2 台で、セッションが 1 つ */
async function room() {
  const a = await hub.machine('app');
  const b = await hub.machine('lib');
  const app = `${a.name}/app`;
  const lib = `${b.name}/lib`;
  const ws = await workspace([app, lib]);
  return { a, b, app, lib, ws, ...(await session(ws)) };
}

async function say(path: string, to: string, body: string): Promise<void> {
  const res = await hub.admin(path, { to, body });
  if (res.status !== 303) throw new Error(`send failed: ${res.status} ${await res.text()}`);
}

const live = async (path: string): Promise<string> => (await hub.admin(`${path}/live`)).text();

/** このセッションで、端末どうしの会話を許可する */
const allow = (path: string) => hub.admin(`${path}/talk`, { talk: 'on' });

/** 画面に出た発言の本文（古い順） */
const bodies = (html: string): string[] =>
  [...html.matchAll(/<div class="body"[^>]*>([^<]*)</g)].map((m) => m[1] ?? '');

const next = async (client: Client) => client.expect('deliver');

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
    const list = await (await hub.admin('/admin/messages')).text();
    expect(list).not.toContain(`${a.name}/@cli</td><td data-label="宛先">${OWNER}<`);
    expect(bodies(await live(path))).toEqual(['unrelated']);
  });
});

describe('複数の宛先', () => {
  const toBoth = (path: string, a: string, b: string, body: string) =>
    hub.admin(path, [
      ['to', a],
      ['to', b],
      ['body', body],
    ]);

  it('宛先ごとに配り、ほかの宛先を知らせ、画面では 1 つの発言にする', async () => {
    const { a, b, app, lib, path } = await room();
    await say(path, lib, 'earlier');
    await b.client.done((await b.client.delivered()).id, true, 'earlier answer');

    expect((await toBoth(path, app, lib, 'both of you')).status).toBe(303);
    const first = await next(a.client);
    const second = await next(b.client);
    expect([first.message.to, first.also]).toEqual([app, [lib]]);
    expect([second.message.to, second.also]).toEqual([lib, [app]]);
    // 同じ指示は、相手宛ての分も履歴に入れない
    expect(first.history.map((h) => h.body)).toEqual(['earlier', 'earlier answer']);
    expect(second.history).toEqual([]);

    const html = await live(path);
    expect(bodies(html).filter((body) => body === 'both of you')).toHaveLength(1);
    expect(html).toContain(`→ ${app}`);
    expect(html).toContain(`→ ${lib}`);
    await a.client.done(first.message.id, true, '');
    await b.client.done(second.message.id, true, '');
  });

  it('1 つでも送れない宛先があれば、どれも送らない。同じ宛先の重ね書きは 1 件', async () => {
    const { b, lib, path } = await room();
    const outsider = await hub.machine('out');
    expect((await toBoth(path, lib, `${outsider.name}/out`, 'not-sent')).status).toBe(400);
    expect((await hub.admin(path, [['body', 'nobody']])).status).toBe(400);
    await b.client.peers();
    expect(await live(path)).not.toContain('not-sent');

    expect((await toBoth(path, lib, lib, 'once')).status).toBe(303);
    const delivered = await next(b.client);
    expect(delivered.also).toEqual([]);
    await b.client.peers();
    await b.client.done(delivered.message.id, true, '');
  });
});

describe('セッションの名前', () => {
  const heading = async (path: string) => /<h1>([^<]*)<\/h1>/.exec(await (await hub.admin(path)).text())?.[1];

  it('名前なしで作ると、最初の指示から付き、後から変えられる', async () => {
    const { b, lib, ws } = await room();
    const create = async () => (await hub.admin(ws, {})).headers.get('Location') ?? '';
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

    expect((await hub.admin(`${path}/title`, { name: '返金 v2' })).status).toBe(303);
    expect(await heading(path)).toBe('返金 v2');
    expect((await hub.admin(`${path}/title`, { name: '  ' })).status).toBe(400);
    expect((await hub.admin(`${ws}/title`, { name: '決済' })).status).toBe(303);
    expect(await heading(ws)).toBe('決済');
    expect((await hub.admin(`${ws}/nothing/title`, { name: 'x' })).status).toBe(404);
  });

  it('本文から名前を作る', () => {
    expect(titleFrom('@mac-mini/video 、PV を作って。尺は 15 秒')).toBe('PV を作って');
    expect(titleFrom('```ts\nconst a = 1\n```\n- Fix config.ts parsing. Then test')).toBe('Fix config.ts parsing');
    expect(titleFrom('あ'.repeat(40))).toBe(`${'あ'.repeat(30)}…`);
    expect(titleFrom('@a/web @a/api')).toBe('');
  });
});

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

describe('画面の保護', () => {
  it('ログインしないと見られず、何も作れず、送れない', async () => {
    const { b, app, lib, ws, path } = await room();
    await say(path, lib, 'confidential-body');
    await b.client.delivered();
    for (const page of ['/admin/chat', ws, path, `${path}/live`]) {
      const res = await hub.request(page);
      expect([page, res.status, res.headers.get('Location')]).toEqual([page, 303, '/admin/login']);
      expect(await res.text()).not.toContain('confidential-body');
    }
    await hub.request('/admin/chat', { form: { name: 'intruder-ws' } });
    await hub.request(ws, { form: { title: 'intruder-session' } });
    await hub.request(`${ws}/members`, { form: { member: app } });
    await hub.request(path, { form: { to: lib, body: 'intruder-body' } });
    await b.client.peers();
    const page = await (await hub.admin(path)).text();
    expect(page).not.toContain('intruder');
    expect(page).toContain('参加者<span class="count">2</span>');
  });

  it('別の Origin からの POST を断る', async () => {
    const { b, app, lib, ws, path } = await room();
    const cookie = await hub.login();
    const posts: [string, Record<string, string>][] = [
      ['/admin/chat', { name: 'forged-ws' }],
      [ws, { title: 'forged-session' }],
      [`${ws}/members`, { member: app }],
      [path, { to: lib, body: 'forged-body' }],
    ];
    for (const [target, form] of posts) {
      const res = await hub.request(target, { form, headers: { Cookie: cookie, Origin: 'https://evil.example' } });
      expect([target, res.status]).toEqual([target, 403]);
    }
    await b.client.peers();
    const page = await (await hub.admin(path)).text();
    expect(page).not.toContain('forged');
    expect(page).toContain('参加者<span class="count">2</span>');
  });

  it('画面の CSP はインラインと eval のスクリプトを許さず、本文を描くスクリプトは会話の画面だけに読ませる', async () => {
    const { ws, path } = await room();
    const res = await hub.admin(path);
    const csp = res.headers.get('Content-Security-Policy') ?? '';
    expect(csp).toContain("script-src 'self';");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain(`frame-src ${hub.origin}/admin/messages/`);
    expect(await res.text()).toContain('<script type="module" src="/static/chat.js">');
    for (const page of ['/admin/chat', ws, `${path}/live`, '/admin']) {
      const other = await hub.admin(page);
      expect(other.headers.get('Content-Security-Policy')).not.toContain("script-src 'unsafe");
      expect(await other.text()).not.toContain('/static/chat.js');
    }
  });

  it('描画のスクリプトは、静的ファイルとして配る', async () => {
    const res = await hub.request('/static/chat.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('javascript');
  });

  it('本文・名前・題の HTML は文字として表示する', async () => {
    const { b, lib } = await room();
    const ws = await workspace([lib], '<i>ws</i>');
    const { path } = await session(ws, '<i>title</i>');
    await say(path, lib, '<img src=x onerror=alert(1)>');
    await b.client.delivered();
    const html = `${await (await hub.admin(path)).text()}${await live(path)}`;
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<i>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('HTML の枠は、ログインした人にだけ、隔離する CSP を付けて配る', async () => {
    const { b, lib, path } = await room();
    await say(path, lib, 'see:\n\n```html\n<p>first</p>\n```\n\n> ```HTML\n> <p>second</p>\n> ```\n\n```js\nx()\n```');
    const { message } = await next(b.client);
    const frame = `/admin/messages/${message.id}/frame`;
    const res = await hub.admin(`${frame}/1`);
    expect(await res.text()).toMatch(/<p>second<\/p>$/);
    const csp = res.headers.get('Content-Security-Policy') ?? '';
    for (const part of ['sandbox allow-scripts;', "default-src 'none'", "connect-src 'none'", "form-action 'none'"]) {
      expect(csp).toContain(part);
    }
    expect(csp).not.toContain('allow-same-origin');
    expect(res.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');

    const anonymous = await hub.request(`${frame}/0`);
    expect([anonymous.status, anonymous.headers.get('Location')]).toEqual([303, '/admin/login']);
    for (const n of ['2', '-1', 'x']) expect((await hub.admin(`${frame}/${n}`)).status).toBe(404);
  });

  it('ないワークスペースや、別のワークスペースのセッションは 404 で、送れない', async () => {
    const { b, lib, id } = await room();
    const other = await workspace([lib], 'other');
    for (const page of ['/admin/chat/nothing', `${other}/${id}`, `${other}/${id}/live`]) {
      expect([page, (await hub.admin(page)).status]).toEqual([page, 404]);
    }
    expect((await hub.admin(`${other}/${id}`, { to: lib, body: 'crossed' })).status).toBe(404);
    await b.client.peers();
  });
});

describe('端末どうしの会話（F15）', () => {
  it('許可がないセッションでは、send を断り、回答のメンションも届けない', async () => {
    const { a, b, app, lib, path } = await room();
    await say(path, app, 'ask lib');
    const delivered = await next(a.client);
    expect(delivered.talk).toEqual([]);
    const instruction = delivered.message;
    expect(await a.client.rejected('app', lib, 'question', instruction.id)).toBe('not_allowed');
    await a.client.done(instruction.id, true, `@${lib} どう思う`);
    await b.client.peers();
  });

  it('許可すると、回答の @ を参加者に依頼として届け、返信は話しかけた側に戻る', async () => {
    const { a, b, app, lib, path, id } = await room();
    const outsider = await hub.machine('ops');
    await allow(path);
    await say(path, app, 'ask lib');
    const delivered = await next(a.client);
    expect(delivered.talk).toEqual([lib]);
    const answer = `@${lib} 確認して。@${outsider.name}/ops も。\n> @${app} は引用`;
    await a.client.done(delivered.message.id, true, answer);

    const asked = await next(b.client);
    expect(asked.message).toMatchObject({ kind: 'request', from: app, body: answer, hop: 1, session: id });
    // 回答と届けた依頼は同じ本文なので、履歴には添えない
    expect(asked.history.map((h) => h.body)).toEqual(['ask lib']);
    expect(asked.talk).toEqual([app]);
    await outsider.client.peers();
    const html = await live(path);
    // 持ち主への回答と、届けた依頼は、1 つの発言。参加者でない相手は理由を出す
    expect(bodies(html).filter((body) => body.startsWith(`@${lib}`))).toHaveLength(1);
    expect(html).toContain(`${outsider.name}/ops：ワークスペースの参加者ではありません`);

    await b.client.done(asked.message.id, true, `@${app} 確認しました`);
    const reply = await a.client.delivered();
    expect(reply).toMatchObject({ kind: 'reply', from: lib, body: `@${app} 確認しました` });
    // 返信で届くので、同じ本文の依頼は重ねない
    await a.client.peers();
    await a.client.done(reply.id, true, 'おわり');
    await b.client.peers();
  });

  it('send で送った相手には、回答の @ を重ねて届けない', async () => {
    const { a, b, app, lib, path } = await room();
    await allow(path);
    await say(path, app, 'ask lib');
    const instruction = await a.client.delivered();
    await a.client.request('app', lib, 'question', instruction.id);
    await b.client.delivered();
    await a.client.done(instruction.id, true, `@${lib} に聞いています`);
    await b.client.peers();
  });

  it('返信へのメンションで続けても、受け渡しの段数の上限で止まり、理由が画面に出る', async () => {
    const { a, b, app, lib, path } = await room();
    await allow(path);
    await say(path, app, 'talk');
    let current = await a.client.delivered();
    for (let hop = 1; hop <= LIMITS.hop; hop++) {
      await a.client.done(current.id, true, `@${lib} ${hop}`);
      const asked = await b.client.delivered();
      expect(asked.hop).toBe(hop);
      await b.client.done(asked.id, true, 'ok');
      current = await a.client.delivered();
    }
    await a.client.done(current.id, true, `@${lib} もう一度`);
    await b.client.peers();
    expect(await live(path)).toContain(`受け渡しが上限（${LIMITS.hop} 段）を超えます`);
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

describe('ワークスペースの端末の振る舞い（F16）', () => {
  it('指示・役割・権限を宛先ごとに配り、参加者を編集しても残る。CLI の依頼には付かない', async () => {
    const { a, b, app, lib, ws, path } = await room();
    const save = await hub.admin(`${ws}/rules`, [
      ['common', '短く\r\n答える'],
      ['member', app],
      ['member', lib],
      [`role:${lib}`, 'レビューだけ'],
      ['readOnly', lib],
      ['attach', app],
    ]);
    expect(save.status).toBe(303);
    await hub.admin(`${ws}/members`, [
      ['member', app],
      ['member', lib],
    ]);
    await say(path, app, 'one');
    expect((await next(a.client)).rules).toEqual({
      common: '短く\n答える',
      role: '',
      readOnly: false,
      attach: true,
      model: '',
      effort: '',
    });
    await say(path, lib, 'two');
    expect((await next(b.client)).rules).toEqual({
      common: '短く\n答える',
      role: 'レビューだけ',
      readOnly: true,
      attach: false,
      model: '',
      effort: '',
    });
    await a.client.request('@cli', lib, 'from cli');
    expect((await next(b.client)).rules).toBeNull();
  });
});

describe('モデルと思考の深さ（F17）', () => {
  it('端末の選択肢を画面に出し、セッションの指定がワークスペースの指定に勝つ', async () => {
    const { a, app, ws, path } = await room();
    a.client.send({
      type: 'options',
      project: 'app',
      options: {
        models: [
          { value: 'small', name: 'Small' },
          { value: 'large', name: 'Large' },
        ],
        efforts: [{ value: 'low', name: 'Low' }],
      },
    });
    await a.client.peers();
    expect(await (await hub.admin(path)).text()).toContain('>Large</option>');

    await hub.admin(`${ws}/rules`, [
      ['member', app],
      ['attach', app],
      [`model:${app}`, 'small'],
      [`effort:${app}`, 'low'],
    ]);
    const asked = async () => {
      await say(path, app, 'go');
      const { message, rules } = await next(a.client);
      await a.client.done(message.id, true, 'ok');
      return [rules?.model, rules?.effort];
    };
    expect(await asked()).toEqual(['small', 'low']);
    await hub.admin(`${path}/models`, [
      ['member', app],
      [`model:${app}`, 'large'],
      [`effort:${app}`, ''],
    ]);
    expect(await asked()).toEqual(['large', 'low']);
    await hub.admin(`${path}/models`, [
      ['member', app],
      [`model:${app}`, ''],
      [`effort:${app}`, ''],
    ]);
    expect(await asked()).toEqual(['small', 'low']);
  });
});

describe('他の端末への依頼の許可', () => {
  it('許可のない端末は、CLI からもセッション外のエージェントからも、他の端末へ依頼できない', async () => {
    const thief = await hub.addMachine(false);
    const client = await hub.open(thief.key);
    await client.register(['own']);
    const other = await hub.machine('target');
    const target = `${other.name}/target`;

    expect(await client.rejected('@cli', target)).toBe('not_allowed');
    // 自分の端末への依頼はできる。それを起点にしても、他の端末へは送れない
    const local = await client.request('@cli', `${thief.name}/own`);
    await client.delivered();
    expect(await client.rejected('own', target, 'relay', local)).toBe('not_allowed');

    await hub.admin(`/admin/machines/${thief.name}/reach`, { reach: 'on' });
    await client.request('@cli', target);
    await client.request('own', target, 'relay', local);
  });
});
