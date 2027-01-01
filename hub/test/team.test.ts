// 招待した人も使うハブ（F20）：人ごとのログインと、招待されたワークスペースと自分の端末だけの権限
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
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
    expect(await text(guest(`${session}/live`))).toContain('<b>あなた</b>');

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
    expect(await (await call(`/${published.id}?${query}`)).json()).toEqual({ html: '<p>d</p>' });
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

  it('接続先は管理者が登録し、許した範囲だけをハブが呼ぶ', async () => {
    const seen: { method: string | undefined; url: string | undefined; key: string | undefined }[] = [];
    const upstream = createServer((request, response) => {
      const key = request.headers['x-key'];
      seen.push({ method: request.method, url: request.url, key: typeof key === 'string' ? key : undefined });
      // `Bearer` の後ろだけを返す相手もいる
      const token = String(key).split(' ')[1];
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ echo: key, token }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/api`;
    try {
      const email = 'caller@example.com';
      const member = as(email);
      const joined = await workspace('呼ぶ');
      const closed = await workspace('呼ばない');
      const link = linkOf(await text(admin('/admin/people/invite', { workspace: idOf(joined) })));
      await member(link, { name: '呼ぶ人' });
      const page = await text(admin('/admin/people'));
      await admin('/admin/people/approve', { invite: /name="invite" value="([0-9a-f]+)"/.exec(page)?.[1] ?? '' });
      const save = (email_: string, url: string) =>
        as(email_)('/admin/connections', [
          ['name', 'echo'],
          ['base', url],
          ['method', 'GET'],
          ['header', 'X-Key'],
          ['secret', 'Bearer top-secret-value'],
          ['perMinute', '5'],
          ['workspace', idOf(joined)],
        ]);
      expect((await save(email, base)).status).toBe(404);
      expect(await status(member('/admin/connections'))).toBe(404);
      expect((await save(OWNER, 'http://example.com/')).status).toBe(400);
      expect((await save(OWNER, base)).status).toBe(303);
      expect(await text(admin('/admin/connections?name=echo'))).not.toContain('top-secret-value');
      // 値を入れ直さずに、送り先の相手は変えられない
      const moved = await admin('/admin/connections', [
        ['name', 'echo'],
        ['base', 'https://elsewhere.example.com/'],
        ['method', 'GET'],
        ['header', 'X-Key'],
        ['perMinute', '5'],
      ]);
      expect(moved.status).toBe(400);

      const path = (await upload(email, idOf(joined), '呼ぶアプリ', '<p>a</p>')).headers.get('Location') ?? '';
      const call = (request: object, at = path, who = email) =>
        post(who, `${at}/api`, { connection: 'echo', ...request });

      // キーはハブが足し、相手が返しても伏せる
      expect(await json(call({ path: 'v1?q=1' }))).toMatchObject({ body: '{"echo":"***","token":"***"}' });
      expect(seen).toEqual([{ method: 'GET', url: '/api/v1?q=1', key: 'Bearer top-secret-value' }]);
      // 移動（3xx）を追わないことは、ここでは確かめられない：テストの環境は、外向きの通信を Node が中継して追う。
      // `wrangler dev` で確かめた（docs/verification.md）
      for (const request of [
        { path: '..%2\tf..%2\tfoutside' },
        { method: 'POST', path: 'v1' },
        { path: '../outside' },
        { path: '%2e%2e/outside' },
        { path: '..%2foutside' },
        { path: 'https://example.com/' },
        { connection: 'nothing', path: 'v1' },
      ]) {
        expect([request.path, (await call(request)).status]).toEqual([request.path, 400]);
      }
      expect(seen).toHaveLength(1);

      // 許していないワークスペースのアプリからは、呼べない
      const other = (await upload(OWNER, idOf(closed), 'x', '<p>x</p>')).headers.get('Location') ?? '';
      expect((await call({ path: 'v1' }, other, OWNER)).status).toBe(400);

      // 1 分の上限（5 回）
      for (let i = 0; i < 4; i += 1) expect((await call({ path: 'v1' })).status).toBe(200);
      expect((await call({ path: 'v1' })).status).toBe(400);
      expect(seen).toHaveLength(5);
    } finally {
      upstream.close();
    }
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
    expect(await status(admin(`/admin/artifacts/new?message=${answer}&n=5`))).toBe(404);
  });
});
