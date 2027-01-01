// 招待した人も使うハブ（F20）：人ごとのログインと、招待されたワークスペースと自分の端末だけの権限
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KEY_PREFIX, SUBPROTOCOL } from '../../shared/protocol.ts';
import { startFakeAccess } from './fake-access.ts';
import { ADMIN_TOKEN, TestHub } from './support.ts';

const OWNER = 'owner@example.com';
const GUEST = 'guest@example.com';
const AUDIENCE = 'aud-of-the-screen';

let access: Awaited<ReturnType<typeof startFakeAccess>>;
let hub: TestHub;

beforeAll(async () => {
  access = await startFakeAccess();
  hub = await TestHub.start(ADMIN_TOKEN, {
    ACCESS_TEAM_DOMAIN: access.team,
    ACCESS_USER_AUD: AUDIENCE,
    ADMIN_EMAIL: OWNER,
  });
});
afterAll(async () => {
  await hub.close();
  access.close();
});

type Form = Record<string, string> | [string, string][];

/** その人のブラウザ */
const as = (email: string) => (path: string, form?: Form) =>
  fetch(`${hub.origin}${path}`, {
    redirect: 'manual',
    method: form === undefined ? 'GET' : 'POST',
    headers: {
      'Cf-Access-Jwt-Assertion': access.token({ aud: [AUDIENCE], email }),
      ...(form === undefined ? {} : { Origin: hub.origin }),
    },
    ...(form === undefined ? {} : { body: new URLSearchParams(form) }),
  });

const admin = as(OWNER);
const text = async (response: Promise<Response>) => (await response).text();
const status = async (response: Promise<Response>) => (await response).status;

/** その人の端末を足して、つなぐ */
async function machine(email: string, name: string, ...projects: string[]) {
  const page = await text(as(email)('/admin/machines', { name }));
  const key = /<pre class="secret"[^>]*>([^<]+)<\/pre>/.exec(page)?.[1] ?? '';
  const client = hub.connect([SUBPROTOCOL, `${KEY_PREFIX}${key}`]);
  await client.opened;
  await client.register(projects);
  return { name, key, client };
}

async function workspace(name: string): Promise<string> {
  return (await admin('/admin/chat', { name })).headers.get('Location') ?? '';
}

const idOf = (path: string): string => path.split('/').at(-1) ?? '';

const linkOf = (page: string): string => /\/admin\/invite\/[A-Za-z0-9_-]+/.exec(page)?.[0] ?? '';

describe('招待した人も使うハブ', () => {
  it('招待から承認まで入れず、招待されたワークスペースと自分の端末だけを使える', async () => {
    // Access を通らないと何も見られず、管理トークンでは入れない
    expect(await status(fetch(`${hub.origin}/admin`, { redirect: 'manual' }))).toBe(401);
    expect(await status(hub.request('/admin/login', { form: { token: ADMIN_TOKEN } }))).toBe(401);
    const guest = as(GUEST);
    expect(await status(guest('/admin/chat'))).toBe(403);

    const mine = await machine(OWNER, 'owner-mac', 'secret', 'shared');
    const joined = await workspace('一緒の仕事');
    const closed = await workspace('自分だけの仕事');
    await admin(`${joined}/members`, { member: 'owner-mac/shared' });
    await admin(`${closed}/members`, { member: 'owner-mac/secret' });
    const closedSession = (await admin(closed, {})).headers.get('Location') ?? '';
    const uploaded = await fetch(`${hub.origin}/admin/files?name=plan.txt`, {
      method: 'POST',
      headers: { 'Cf-Access-Jwt-Assertion': access.token({ aud: [AUDIENCE], email: OWNER }), Origin: hub.origin },
      body: 'closed plan',
    });
    const file: { id: string } = await uploaded.json();
    await admin(closedSession, { to: 'owner-mac/secret', body: '内緒の指示', file: file.id });
    const secretRequest = await mine.client.delivered();

    // 招待：リンクは 1 回だけ。承認するまで入れない
    const link = linkOf(await text(admin('/admin/people/invite', { workspace: idOf(joined) })));
    expect(link).not.toBe('');
    expect(await text(guest(link))).toContain('参加を申し込む');
    await guest(link, { name: 'ゲスト' });
    expect(await status(guest('/admin/chat'))).toBe(403);
    expect(await status(as('intruder@example.com')(link))).toBe(404);
    const waiting = await text(admin('/admin/people'));
    expect(waiting).toContain(GUEST);
    const invite = /name="invite" value="([0-9a-f]+)"/.exec(waiting)?.[1] ?? '';
    expect(await status(guest('/admin/people/approve', { invite }))).toBe(403);
    await admin('/admin/people/approve', { invite });

    // 見えるのは、招待されたワークスペースだけ
    const list = await text(guest('/admin/chat'));
    expect(list).toContain('一緒の仕事');
    expect(list).not.toContain('自分だけの仕事');
    for (const path of [
      closed,
      closedSession,
      `${closedSession}/live`,
      `/admin/messages?workspace=${idOf(closed)}`,
      `/admin/files?workspace=${idOf(closed)}`,
      `/admin/messages/${secretRequest.id}`,
      `/admin/files/${file.id}`,
      '/admin/machines/owner-mac',
      '/admin/projects/owner-mac/secret',
      '/admin/people',
    ]) {
      expect([path, await status(guest(path))]).toEqual([path, 404]);
    }
    expect(await text(guest('/admin/messages'))).not.toContain(secretRequest.id);
    expect(await text(guest('/admin'))).not.toContain('owner-mac/secret');

    // 管理者だけの操作
    for (const [path, form] of [
      ['/admin/chat', { name: '勝手に作る' }],
      [`${joined}/title`, { name: '名前を変える' }],
      [`${joined}/delete`, {}],
      [`/admin/messages/${secretRequest.id}/delete`, {}],
      [`/admin/files/${file.id}/delete`, {}],
      ['/admin/people/invite', { workspace: idOf(closed) }],
      ['/admin/machines/owner-mac/reach', { reach: 'on' }],
      ['/admin/machines/owner-mac/rekey', {}],
      ['/admin/machines/owner-mac/manage', { manage: 'on' }],
      ['/admin/machines/owner-mac/revoke', {}],
      [closed, {}],
    ] as const) {
      expect([path, await status(guest(path, form))]).toEqual([path, 404]);
    }
    expect(await status(guest(closedSession, { to: 'owner-mac/secret', body: 'x' }))).toBe(404);

    // 自分の端末は足せる。参加させられるのは、自分の端末だけ
    const theirs = await machine(GUEST, 'guest-mac', 'app');
    await guest(`${joined}/members`, { member: 'guest-mac/app' });
    expect(
      await status(
        guest(`${joined}/members`, [
          ['member', 'guest-mac/app'],
          ['member', 'owner-mac/secret'],
        ]),
      ),
    ).toBe(400);
    const members = await text(admin(joined));
    expect(members).toContain('data-address="owner-mac/shared"');
    expect(members).toContain('data-address="guest-mac/app"');
    expect(members).not.toContain('data-address="owner-mac/secret"');
    // 全員への指示と、他人の端末の振る舞いは変えられない。管理者も他人のキーは受け取れない
    await admin(`${joined}/rules`, {
      common: '全員への指示',
      member: 'owner-mac/shared',
      'role:owner-mac/shared': '元',
    });
    await guest(`${joined}/rules`, {
      common: '書き換え',
      member: 'owner-mac/shared',
      'role:owner-mac/shared': '乗っ取り',
    });
    const rules = await text(admin(joined));
    expect(rules).toContain('全員への指示');
    expect(rules).not.toContain('書き換え');
    expect(rules).not.toContain('乗っ取り');
    expect(await status(admin('/admin/machines/guest-mac/rekey', {}))).toBe(404);

    // 端末の経路：宛先の一覧は、自分の端末と一緒の参加者だけ
    expect((await theirs.client.peers()).map((p) => p.address).sort()).toEqual(['guest-mac/app', 'owner-mac/shared']);
    const refused = async (to: string, session: string | null) => {
      theirs.client.send({ type: 'send', ref: 'r', from: '@cli', to, body: 'x', cause: null, files: [], session });
      return (await theirs.client.expect('error')).message;
    };
    await admin('/admin/machines/owner-mac/reach', { reach: 'on' });
    await guest('/admin/machines/guest-mac/reach', { reach: 'on' });
    expect(await refused('owner-mac/shared', null)).toContain('セッションの中でだけ');
    expect(await refused('owner-mac/secret', idOf(closedSession))).toContain('そのセッションはありません');
    const download = await fetch(`${hub.origin}/v1/files/${file.id}`, {
      headers: { Authorization: `Bearer ${theirs.key}` },
    });
    expect(download.status).toBe(404);

    // 共有のセッションへは送れて、受ける側には、誰の依頼かが伝わる
    const session = (await guest(joined, {})).headers.get('Location') ?? '';
    await guest(session, { to: 'owner-mac/shared', body: '画面からの依頼' });
    const fromScreen = await mine.client.delivered();
    expect(fromScreen).toMatchObject({ from: '@owner', person: 'ゲスト', body: '画面からの依頼' });
    theirs.client.send({
      type: 'send',
      ref: 'r2',
      from: '@cli',
      to: 'owner-mac/shared',
      body: '端末からの依頼',
      cause: null,
      files: [],
      session: idOf(session),
    });
    await theirs.client.expect('sent');
    expect((await mine.client.delivered()).person).toBe('ゲスト');
    const shown = await text(admin(`${session}/live`));
    expect(shown).toContain('<b>ゲスト</b>');
    expect(shown).toContain('guest-mac/@cli（ゲスト）');
    // 自分の指示は自分の吹き出しになり、読み上げ用に名前が残る
    expect(await text(guest(`${session}/live`))).toMatch(
      /<li class="msg mine"[^>]*>.*?<b class="sr-only">あなた<\/b>/s,
    );

    // 画面から上げて、まだ送っていないファイルは、上げた人のもの
    const draft = await fetch(`${hub.origin}/admin/files?name=draft.txt`, {
      method: 'POST',
      headers: { 'Cf-Access-Jwt-Assertion': access.token({ aud: [AUDIENCE], email: OWNER }), Origin: hub.origin },
      body: 'draft',
    });
    const unsent: { id: string } = await draft.json();
    expect(await status(guest(`/admin/files/${unsent.id}`))).toBe(404);
    expect(await status(guest(session, { to: 'owner-mac/shared', body: '他人の添付', file: unsent.id }))).toBe(400);

    // 招待を外すと、画面にも入れず、端末のキーも使えない
    await admin('/admin/people/remove', { email: GUEST });
    expect(await status(guest('/admin/chat'))).toBe(403);
    expect(await theirs.client.closed).toBe(4001);
    expect(await text(admin(joined))).not.toContain('data-address="guest-mac/app"');
    // 失効した端末の名前は、別の人が使えない（過去の依頼が、名前で残っている）
    expect(await status(admin('/admin/machines', { name: 'guest-mac' }))).toBe(409);
  });

  it('招待を外すと、その人が始めた、他人の端末どうしの受け渡しも取り消す', async () => {
    const email = 'third@example.com';
    const member = as(email);
    const joined = await workspace('起点');
    const link = linkOf(await text(admin('/admin/people/invite', { workspace: idOf(joined) })));
    await member(link, { name: '三人目' });
    const invite = /name="invite" value="([0-9a-f]+)"/.exec(await text(admin('/admin/people')))?.[1] ?? '';
    await admin('/admin/people/approve', { invite });

    const a = await machine(OWNER, 'chain-a', 'app');
    const b = await machine(OWNER, 'chain-b', 'app');
    await admin(`${joined}/members`, [
      ['member', 'chain-a/app'],
      ['member', 'chain-b/app'],
    ]);
    const session = (await member(joined, {})).headers.get('Location') ?? '';
    await member(`${session}/talk`, { talk: 'on' });
    await member(session, { to: 'chain-a/app', body: '始める' });
    const started = await a.client.delivered();
    await a.client.done(started.id, true, '@chain-b/app 続けて');
    const passed = await b.client.delivered();

    await admin('/admin/people/remove', { email });
    expect(await b.client.expect('cancel')).toMatchObject({ id: passed.id });
  });

  it('参加やワークスペースを外すと、その先の受け渡しと履歴の読み取りが止まる', async () => {
    const email = 'second@example.com';
    const member = as(email);
    const joined = await workspace('受け渡し');
    const link = linkOf(await text(admin('/admin/people/invite', { workspace: idOf(joined) })));
    await member(link, { name: '二人目' });
    const invite = /name="invite" value="([0-9a-f]+)"/.exec(await text(admin('/admin/people')))?.[1] ?? '';
    await admin('/admin/people/approve', { invite });

    const first = await machine(OWNER, 'relay-mac', 'one', 'two');
    const theirs = await machine(email, 'second-mac', 'app');
    await admin(`${joined}/members`, [
      ['member', 'relay-mac/one'],
      ['member', 'relay-mac/two'],
    ]);
    await member(`${joined}/members`, { member: 'second-mac/app' });
    const session = (await member(joined, {})).headers.get('Location') ?? '';
    await member(`${session}/talk`, { talk: 'on' });

    // 二人目が始めた受け渡しは、外した後に進まない
    await member(session, { to: 'relay-mac/one', body: '始める' });
    const started = await first.client.delivered();
    // 参加から外れた宛先の回答は、転送しない
    await admin(`${joined}/members`, [
      ['member', 'relay-mac/two'],
      ['member', 'second-mac/app'],
    ]);
    await first.client.done(started.id, true, '@relay-mac/two 続けて');
    // 転送されていれば、一覧の返事より先に配達が届く
    await first.client.peers();
    await member(session, { to: 'second-mac/app', body: '端末あて' });
    const toTheirs = await theirs.client.delivered();
    expect(toTheirs.body).toBe('端末あて');
    // 外されたワークスペースの依頼は、自分の端末の詳細にも出ない
    expect(await text(member('/admin/projects/second-mac/app'))).toContain('端末あて');
    await admin('/admin/people/workspaces', { email });
    const detail = await text(member('/admin/projects/second-mac/app'));
    expect(detail).not.toContain('端末あて');
    expect(await status(member(session))).toBe(404);
  });
});

describe('共有アーティファクト', () => {
  /** 画面と同じ、HTML ファイルの追加 */
  const upload = (email: string, workspaceId: string, name: string, html: string, id = '') => {
    const form = new FormData();
    form.set('workspace', workspaceId);
    form.set('name', name);
    form.set('id', id);
    form.set('file', new File([html], 'app.html', { type: 'text/html' }));
    return fetch(`${hub.origin}/admin/artifacts`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Cf-Access-Jwt-Assertion': access.token({ aud: [AUDIENCE], email }), Origin: hub.origin },
      body: form,
    });
  };
  const write = (email: string, path: string, key: string, value: string | null) =>
    fetch(`${hub.origin}${path}/state`, {
      method: 'POST',
      headers: {
        'Cf-Access-Jwt-Assertion': access.token({ aud: [AUDIENCE], email }),
        Origin: hub.origin,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ key, value }),
    });

  it('ワークスペースを使える人と端末だけが、版を足し、状態を共有する', async () => {
    const email = 'maker@example.com';
    const member = as(email);
    const joined = await workspace('作る');
    const closed = await workspace('よそ');
    const link = linkOf(await text(admin('/admin/people/invite', { workspace: idOf(joined) })));
    await member(link, { name: '作り手' });
    const invite = /name="invite" value="([0-9a-f]+)"/.exec(await text(admin('/admin/people')))?.[1] ?? '';
    await admin('/admin/people/approve', { invite });

    const created = await upload(email, idOf(joined), '進捗', '<h1>v1</h1>');
    const path = created.headers.get('Location') ?? '';
    expect(path).toMatch(/^\/admin\/artifacts\//);
    expect((await upload(email, idOf(closed), 'x', '<p>x</p>')).status).toBe(404);
    await upload(OWNER, idOf(joined), '', '<h1>v2</h1>', idOf(path));

    // 枠は、通信できない隔離した文書で、状態の橋渡しを持つ
    const frame = await member(`${path}/frame`);
    expect(frame.headers.get('Content-Security-Policy')).toContain(
      "sandbox allow-scripts allow-forms; default-src 'none'",
    );
    expect(frame.headers.get('Content-Security-Policy')).toContain("form-action 'none'");
    const document = await frame.text();
    expect(document).toContain('window.sympathy=');
    expect(document).toContain('<h1>v2</h1>');
    expect(await text(member(`${path}/frame?v=1`))).toContain('<h1>v1</h1>');
    expect(await text(member(path))).toContain('版 2（管理者');

    expect((await write(email, path, 'task1', '{"done":true}')).status).toBe(200);
    expect((await write(OWNER, path, 'note', '"hi"')).status).toBe(200);
    expect((await write(email, path, 'bad', 'not json')).status).toBe(400);
    expect((await write(email, path, 'big', JSON.stringify('x'.repeat(70_000)))).status).toBe(400);
    const state: { revision: number; state?: unknown } = await (await member(`${path}/state`)).json();
    expect(state.state).toEqual({ note: 'hi', task1: { done: true } });
    const unchanged: object = await (await member(`${path}/state?since=${state.revision}`)).json();
    expect(unchanged).toEqual({ revision: state.revision });
    await write(email, path, 'note', null);
    const after: { state: unknown } = await (await member(`${path}/state?since=${state.revision}`)).json();
    expect(after.state).toEqual({ task1: { done: true } });

    // 招待されていないワークスペースのものは、見えも触れもしない
    const other = (await upload(OWNER, idOf(closed), '内緒', '<p>secret</p>')).headers.get('Location') ?? '';
    for (const p of [other, `${other}/frame`, `${other}/state`, `/admin/artifacts?workspace=${idOf(closed)}`]) {
      expect([p, await status(member(p))]).toEqual([p, 404]);
    }
    expect((await write(email, other, 'k', '1')).status).toBe(404);
    expect(await status(member(`${path}/delete`, {}))).toBe(404);

    // 端末：エージェントは参加しているセッションで、CLI は許可があるときに使える
    const device = await machine(email, 'maker-mac', 'app', 'outside');
    await member(`${joined}/members`, { member: 'maker-mac/app' });
    const session = idOf((await member(joined, {})).headers.get('Location') ?? '');
    const call = (route: string, body?: object) =>
      fetch(`${hub.origin}/v1/artifacts${route}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: `Bearer ${device.key}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const agent = { session, project: 'app' };
    const query = `session=${session}&project=app`;
    const published: { id: string } = await (await call('', { ...agent, name: '端末から', html: '<p>d</p>' })).json();
    expect(await (await call(`/${published.id}?${query}`)).json()).toEqual({ html: '<p>d</p>', version: 1 });
    expect((await call(`/${published.id}/state`, { ...agent, key: 'k', value: '1' })).status).toBe(200);
    expect(await (await call(`/${published.id}/state?${query}`)).json()).toMatchObject({ state: { k: 1 } });
    expect((await call(`/${published.id}?session=${session}&project=outside`)).status).toBe(404);
    expect((await call(`/${idOf(other)}?${query}`)).status).toBe(404);
    expect((await call(`?workspace=${idOf(joined)}`)).status).toBe(404);
    await member('/admin/machines/maker-mac/reach', { reach: 'on' });
    expect((await call(`?workspace=${idOf(joined)}`)).status).toBe(200);
    expect((await call(`?workspace=${idOf(closed)}`)).status).toBe(404);
    expect((await call(`/${idOf(other)}`)).status).toBe(404);

    // 管理者は削除できる。ワークスペースを消すと、一緒に消える
    expect(await status(admin(`${path}/delete`, {}))).toBe(303);
    expect(await status(member(path))).toBe(404);
    await admin(`${closed}/delete`, {});
    expect(await status(admin(other))).toBe(404);
  });

  /** 画面の橋渡しと同じ、JSON の要求 */
  const post = (email: string, path: string, body: object) =>
    fetch(`${hub.origin}${path}`, {
      method: 'POST',
      headers: {
        'Cf-Access-Jwt-Assertion': access.token({ aud: [AUDIENCE], email }),
        Origin: hub.origin,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  const json = async (response: Promise<Response>): Promise<unknown> => (await response).json();

  it('管理者の鍵は、招待した人には発行も取り消しもできない', async () => {
    const email = 'nokey@example.com';
    const link = linkOf(await text(admin('/admin/people/invite', { workspace: idOf(await workspace('鍵')) })));
    await as(email)(link, { name: '鍵なし' });
    const page = await text(admin('/admin/people'));
    await admin('/admin/people/approve', { invite: /name="invite" value="([0-9a-f]+)"/.exec(page)?.[1] ?? '' });
    expect(await status(as(email)('/admin/admin-keys', { name: 'x' }))).toBe(404);
    expect(await status(as(email)('/admin/admin-keys'))).toBe(404);
    expect(await status(as(email)(`/admin/admin-keys/${'0'.repeat(64)}/delete`, {}))).toBe(404);
    expect(await text(as(email)('/admin'))).not.toContain('管理者の鍵');
  });

  it('表は、ワークスペースを使える人が読み書きする', async () => {
    const email = 'table@example.com';
    const member = as(email);
    const joined = await workspace('表');
    const closed = await workspace('表のよそ');
    const link = linkOf(await text(admin('/admin/people/invite', { workspace: idOf(joined) })));
    await member(link, { name: '表の人' });
    const page = await text(admin('/admin/people'));
    await admin('/admin/people/approve', { invite: /name="invite" value="([0-9a-f]+)"/.exec(page)?.[1] ?? '' });
    const path = (await upload(email, idOf(joined), '在庫', '<p>t</p>')).headers.get('Location') ?? '';
    const other = (await upload(OWNER, idOf(closed), '内緒', '<p>s</p>')).headers.get('Location') ?? '';
    const db = (request: object) => post(email, `${path}/db`, { collection: 'items', ...request });

    const revision = async () => ((await json(member(`${path}/state`))) as { revision: number }).revision;
    const before = await revision();
    const apple = (await json(db({ op: 'add', data: { name: 'りんご', count: 3, sold: false } }))) as { id: string };
    expect(await revision()).toBeGreaterThan(before);
    await db({ op: 'add', data: { name: 'みかん', count: 10, sold: true } });
    await db({ op: 'add', data: { name: 'ぶどう', count: 1, sold: false } });

    const names = async (query: object) =>
      ((await json(db({ op: 'list', ...query }))) as { name: string }[]).map((r) => r.name);
    expect(await names({})).toEqual(['りんご', 'みかん', 'ぶどう']);
    expect(await names({ where: { sold: false }, sort: 'count' })).toEqual(['ぶどう', 'りんご']);
    expect(await names({ sort: 'count', desc: true, limit: 2 })).toEqual(['みかん', 'りんご']);
    expect(await names({ where: { count: 10 } })).toEqual(['みかん']);

    // 更新は、指定した項目だけ。id は書き換わらない
    await db({ op: 'update', id: apple.id, data: { count: 2, id: 'x' } });
    expect(await json(db({ op: 'get', id: apple.id }))).toEqual({
      id: apple.id,
      name: 'りんご',
      count: 2,
      sold: false,
    });
    expect(await json(db({ op: 'remove', id: apple.id }))).toBe(true);
    expect(await names({})).toEqual(['みかん', 'ぶどう']);

    for (const bad of [
      { op: 'add', data: 'text' },
      { op: 'add', data: { big: 'x'.repeat(70_000) } },
      { op: 'list', where: { 'a"]': 1 } },
      { op: 'list', collection: 'Bad Name' },
      { op: 'update', id: apple.id, data: {} },
      { op: 'drop', id: apple.id },
    ]) {
      expect([bad.op, (await db(bad)).status]).toEqual([bad.op, 400]);
    }
    expect((await post(email, `${other}/db`, { op: 'list', collection: 'items' })).status).toBe(404);
    expect((await db({ op: 'add', data: { big: 'x'.repeat(300_000) } })).status).toBe(413);
  });

  it('外部との通信は、管理者が許可した版の枠だけに開く', async () => {
    const email = 'net@example.com';
    const member = as(email);
    const joined = await workspace('通信');
    const link = linkOf(await text(admin('/admin/people/invite', { workspace: idOf(joined) })));
    await member(link, { name: '通信の人' });
    const page = await text(admin('/admin/people'));
    await admin('/admin/people/approve', { invite: /name="invite" value="([0-9a-f]+)"/.exec(page)?.[1] ?? '' });
    const path = (await upload(email, idOf(joined), '天気', '<p>v1</p>')).headers.get('Location') ?? '';
    const policy = async (v: number | null) =>
      (await member(`${path}/frame${v === null ? '' : `?v=${v}`}`)).headers.get('Content-Security-Policy') ?? '';

    expect(await policy(null)).toContain("default-src 'none'");
    expect(await policy(null)).not.toContain('https:');
    // 招待した人は、許可できない
    expect(await status(member(`${path}/network`, { version: '1', allow: 'on' }))).toBe(404);
    expect(await status(member(`${path}/source?v=1`))).toBe(404);
    const source = await admin(`${path}/source?v=1`);
    expect(source.headers.get('Content-Type')).toContain('text/plain');
    expect(await source.text()).toBe('<p>v1</p>');
    expect(await text(member(path))).not.toContain('外部通信を許可');
    // 止められた時に出す帯は、許可していない版にだけある。招待した人には、許可のボタンを出さない
    const banner = /<div class="blocked-notice".*?<\/div>/s;
    expect(banner.exec(await text(member(path)))?.[0]).toContain('管理者に許可を依頼');
    expect(banner.exec(await text(member(path)))?.[0]).not.toContain('popovertarget');
    expect(banner.exec(await text(admin(path)))?.[0]).toContain('popovertarget="network"');
    expect(await status(admin(`${path}/network`, { version: '9', allow: 'on' }))).toBe(404);

    expect(await status(admin(`${path}/network`, { version: '1', allow: 'on' }))).toBe(303);
    const allowed = await policy(1);
    expect(allowed).toContain('connect-src https:');
    expect(allowed).toContain("script-src 'unsafe-inline' https:");
    // 許可しても、隔離と送信の禁止は変わらない
    expect(allowed).toContain('sandbox allow-scripts allow-forms;');
    expect(allowed).toContain("form-action 'none'");
    expect(allowed).not.toContain('unsafe-eval');
    expect(await text(member(path))).toContain('外部通信を許可中');
    expect(await text(member(path))).not.toContain('data-blocked');

    // 新しい版には引き継がない
    await upload(email, idOf(joined), '', '<p>v2</p>', idOf(path));
    expect(await policy(null)).not.toContain('https:');
    expect(await policy(1)).toContain('connect-src https:');

    await admin(`${path}/network`, { version: '1' });
    expect(await policy(1)).not.toContain('https:');
  });

  it('アプリからの送信・エラー・在席は、ワークスペースを使える人だけ', async () => {
    const owner = await machine(OWNER, 'app-mac', 'app');
    const joined = await workspace('操作');
    const closed = await workspace('操作のよそ');
    await admin(`${joined}/members`, { member: 'app-mac/app' });
    const email = 'actor@example.com';
    const member = as(email);
    const link = linkOf(await text(admin('/admin/people/invite', { workspace: idOf(joined) })));
    await member(link, { name: '操作する人' });
    const page = await text(admin('/admin/people'));
    await admin('/admin/people/approve', { invite: /name="invite" value="([0-9a-f]+)"/.exec(page)?.[1] ?? '' });
    const path = (await upload(email, idOf(joined), '操作盤', '<p>v1</p>')).headers.get('Location') ?? '';
    const other = (await upload(OWNER, idOf(closed), 'x', '<p>x</p>')).headers.get('Location') ?? '';
    for (const route of ['errors', 'presence', 'send']) {
      expect([route, (await post(email, `${other}/${route}`, { client: 'c1', version: 1 })).status]).toEqual([
        route,
        404,
      ]);
    }

    // 送信は、本人の指示として届き、アプリからのものだと添える。宛先は参加者だけ
    const send = (body: object) => post(email, `${path}/send`, { version: 1, session: null, body: '調べて', ...body });
    expect((await send({ to: [] })).status).toBe(400);
    expect((await send({ to: ['nobody/none'] })).status).toBe(400);
    expect((await send({ to: ['app-mac/app'], version: 9 })).status).toBe(400);
    const sent = (await json(send({ to: ['app-mac/app'] }))) as { session: string };
    const received = await owner.client.delivered();
    expect(received).toMatchObject({ person: '操作する人', session: sent.session });
    expect(received.body).toBe('（アーティファクト「操作盤」版 1 から、本人が確かめて送った内容）\n調べて');
    // 次からの送信先の初期値は、いま送ったセッション
    expect(await text(member(path))).toContain(`<option value="${sent.session}" selected="">`);

    // 画面で見えない文字と長い空白は、送る前に落とす
    await send({ to: ['app-mac/app'], session: sent.session, body: `a${'\n'.repeat(50)}b\u{E0041}\u200b\u2028c` });
    expect((await owner.client.delivered()).body.split('\n').slice(1)).toEqual(['a', '', 'b', 'c']);

    // エラーは、最新の版の分だけを残す
    await post(email, `${path}/errors`, { version: 1, text: 'x is not defined (3 行目)' });
    await post(email, `${path}/errors`, { version: 1, text: 'x is not defined (3 行目)' });
    const device = await machine(email, 'actor-mac', 'app');
    await member('/admin/machines/actor-mac/reach', { reach: 'on' });
    const errors = async () =>
      (await fetch(`${hub.origin}/v1/artifacts/${idOf(path)}/errors`, {
        headers: { Authorization: `Bearer ${device.key}` },
      }).then((r) => r.json())) as { version: number; errors: { text: string; by: string }[] };
    expect(await errors()).toMatchObject({ version: 1, errors: [{ by: '操作する人' }] });
    await upload(email, idOf(joined), '', '<p>v2</p>', idOf(path));
    await post(email, `${path}/errors`, { version: 1, text: '古い版のエラー' });
    expect(await errors()).toEqual({ version: 2, errors: [] });

    // 在席：他の人の席は、画面の ID が同じでも別のもの
    const beat = async (who: string, value: string | null) =>
      (await json(post(who, `${path}/presence`, { client: 'same', value }))) as {
        people: { name: string; me: boolean; value: unknown }[];
      };
    await beat(OWNER, '{"row":1}');
    const seen = await beat(email, '"見ている"');
    expect(seen.people.map((p) => [p.name, p.me, p.value])).toEqual([
      ['管理者', false, { row: 1 }],
      ['操作する人', true, '見ている'],
    ]);
    expect((await post(email, `${path}/presence`, { client: 'same', value: 'not json' })).status).toBe(400);
  });

  it('「あとで」の依頼は配らず、受信箱は見える人だけが扱える', async () => {
    const owner = await machine(OWNER, 'box-mac', 'app');
    const joined = await workspace('受信');
    await admin(`${joined}/members`, { member: 'box-mac/app' });
    const session = (await admin(joined, {})).headers.get('Location') ?? '';
    await admin(session, { to: 'box-mac/app', body: 'あとで見て', later: 'on' });
    // 次に送ったふつうの指示が、先に届く
    await admin(session, { to: 'box-mac/app', body: 'すぐ' });
    const now = await owner.client.delivered();
    expect(now.body).toBe('すぐ');
    expect(await text(admin(`${session}/live`))).toContain('端末で取り出すまで待ちます');

    const page = await text(admin('/admin/inbox'));
    expect(page).toContain('あとで見て');
    const cancel = /\/admin\/inbox\/[0-9a-f-]+\/cancel/.exec(page)?.[0] ?? '';

    // 招待した人には見えず、取り消せない
    const email = 'outsider@example.com';
    const member = as(email);
    const other = await workspace('よそ');
    const link = linkOf(await text(admin('/admin/people/invite', { workspace: idOf(other) })));
    await member(link, { name: 'よその人' });
    const people = await text(admin('/admin/people'));
    await admin('/admin/people/approve', { invite: /name="invite" value="([0-9a-f]+)"/.exec(people)?.[1] ?? '' });
    expect(await text(member('/admin/inbox'))).not.toContain('あとで見て');
    expect(await status(member(cancel, {}))).toBe(404);

    // 端末の口：別の端末の鍵では、取り出せない
    const stranger = await machine(email, 'stranger-mac', 'app');
    const take = (key: string) =>
      fetch(`${hub.origin}/v1/inbox/${cancel.split('/').at(-2)}/take`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}` },
      }).then((r) => r.status);
    expect(await take(stranger.key)).toBe(404);

    // 受信箱は別の上限。いっぱいでも、ふつうの依頼は届く
    for (let i = 1; i < 50; i += 1) await admin(session, { to: 'box-mac/app', body: `後 ${i}`, later: 'on' });
    expect(await status(admin(session, { to: 'box-mac/app', body: 'あふれ', later: 'on' }))).toBe(400);
    expect(await status(admin(session, { to: 'box-mac/app', body: 'まだ届く' }))).toBe(303);

    await admin(cancel, {});
    expect(await take(owner.key)).toBe(404);
    expect(await text(admin('/admin/inbox'))).toContain('取り消し</span>');
  });

  it('会話の HTML を、そのまま保存できる', async () => {
    const owner = await machine(OWNER, 'html-mac', 'app');
    const joined = await workspace('保存');
    await admin(`${joined}/members`, { member: 'html-mac/app' });
    const session = (await admin(joined, {})).headers.get('Location') ?? '';
    await admin(session, { to: 'html-mac/app', body: '作って' });
    const asked = await owner.client.delivered();
    await owner.client.done(asked.id, true, 'できました\n\n```html\n<title>投票</title><button>はい</button>\n```\n');
    const live = await text(admin(`${session}/live`));
    const answer = [...live.matchAll(/data-id="([0-9a-f-]+)"/g)].at(-1)?.[1] ?? '';
    const form = await text(admin(`/admin/artifacts/new?message=${answer}&n=0`));
    expect(form).toContain('value="投票"');
    const saved = await admin('/admin/artifacts/from-message', { message: answer, n: '0', name: '投票', id: '' });
    expect(await text(admin(`${saved.headers.get('Location')}/frame`))).toContain('<button>はい</button>');
    // 会話から保存したアプリは、その会話へ送るのが初期値
    const from = session.split('/').at(-1) ?? '';
    expect(await text(admin(saved.headers.get('Location') ?? ''))).toContain(`<option value="${from}" selected="">`);
    expect(await status(admin(`/admin/artifacts/new?message=${answer}&n=5`))).toBe(404);
  });
});
