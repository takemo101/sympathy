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
