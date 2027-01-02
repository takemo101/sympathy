// 招待した人も使うハブ（F20）：人ごとのログインと、招待されたワークスペースと自分の端末だけの権限
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OverviewData } from '../src/api/machines.ts';
import type { InboxData } from '../src/api/messages.ts';
import type { ChatLiveView, ChatView, PeopleList } from '../src/hub-types.ts';
import { ADMIN_TOKEN, type TestHub } from './support.ts';
import { type Access, AUDIENCE, idOf, linkOf, OWNER, startTeamHub, status, teamHelpers, text } from './team-support.ts';

const GUEST = 'guest@example.com';

let access: Access;
let hub: TestHub;

beforeAll(async () => {
  ({ access, hub } = await startTeamHub());
});
afterAll(async () => {
  await hub.close();
  access.close();
});

const { as, admin, machine, workspace } = teamHelpers(
  () => hub,
  () => access,
);

type As = ReturnType<typeof as>;

const json = async <T>(response: Promise<Response>) => (await response).json() as Promise<T>;
/** 画面の URL に対する、値と操作の口 */
const api = (page: string) => page.replace(/^\/admin/, '/admin/api');
/** 操作して、移る先の画面の URL を受け取る */
const created = async (response: Promise<Response>) => (await json<{ to: string }>(response)).to;
const addresses = async (workspace: string) =>
  (await json<ChatView>(admin(api(workspace)))).current?.members.map((m) => m.address);
const pendingInvite = async () =>
  (await json<PeopleList>(admin('/admin/api/people'))).invites.find((i) => i.claim !== null)?.id ?? '';

/** 招待して、申し込みを承認する */
async function join(member: As, name: string, workspaceUrl: string) {
  const link = linkOf(await text(admin('/admin/api/people/invite', { workspace: idOf(workspaceUrl) })));
  await member(link, { name });
  await admin('/admin/api/people/approve', { invite: await pendingInvite() });
}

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
    await admin(`${api(joined)}/members`, { member: 'owner-mac/shared' });
    await admin(`${api(closed)}/members`, { member: 'owner-mac/secret' });
    const closedSession = await created(admin(api(closed), {}));
    const uploaded = await fetch(`${hub.origin}/admin/files?name=plan.txt`, {
      method: 'POST',
      headers: { 'Cf-Access-Jwt-Assertion': access.token({ aud: [AUDIENCE], email: OWNER }), Origin: hub.origin },
      body: 'closed plan',
    });
    const file: { id: string } = await uploaded.json();
    await admin(api(closedSession), { to: 'owner-mac/secret', body: '内緒の指示', file: file.id });
    const secretRequest = await mine.client.delivered();

    // 招待：リンクは 1 回だけ。承認するまで入れない
    const link = linkOf(await text(admin('/admin/api/people/invite', { workspace: idOf(joined) })));
    expect(link).not.toBe('');
    expect(await text(guest(link))).toContain('参加を申し込む');
    await guest(link, { name: 'ゲスト' });
    expect(await status(guest('/admin/chat'))).toBe(403);
    expect(await status(as('intruder@example.com')(link))).toBe(404);
    expect(await text(admin('/admin/api/people'))).toContain(GUEST);
    const invite = await pendingInvite();
    expect(await status(guest('/admin/api/people/approve', { invite }))).toBe(403);
    await admin('/admin/api/people/approve', { invite });

    // 見えるのは、招待されたワークスペースだけ
    const list = await text(guest('/admin/api/chat'));
    expect(list).toContain('一緒の仕事');
    expect(list).not.toContain('自分だけの仕事');
    for (const path of [
      api(closed),
      api(closedSession),
      `${api(closedSession)}/live`,
      `/admin/api/messages?workspace=${idOf(closed)}`,
      `/admin/api/files?workspace=${idOf(closed)}`,
      `/admin/api/messages/${secretRequest.id}`,
      `/admin/files/${file.id}`,
      '/admin/api/machines/owner-mac',
      '/admin/api/projects/owner-mac/secret',
      '/admin/api/people',
      '/admin/people',
    ]) {
      expect([path, await status(guest(path))]).toEqual([path, 404]);
    }
    expect(await text(guest('/admin/api/messages'))).not.toContain(secretRequest.id);
    expect(await text(guest('/admin/api'))).not.toContain('owner-mac/secret');

    // 管理者だけの操作
    for (const [path, form] of [
      ['/admin/api/chat', { name: '勝手に作る' }],
      [`${api(joined)}/title`, { name: '名前を変える' }],
      [`${api(joined)}/delete`, {}],
      [`/admin/api/messages/${secretRequest.id}/delete`, {}],
      [`/admin/api/files/${file.id}/delete`, {}],
      ['/admin/api/people/invite', { workspace: idOf(closed) }],
      ['/admin/api/machines/owner-mac/reach', { reach: 'on' }],
      ['/admin/api/machines/owner-mac/rekey', {}],
      ['/admin/api/machines/owner-mac/manage', { manage: 'on' }],
      ['/admin/api/machines/owner-mac/revoke', {}],
      [api(closed), {}],
    ] as const) {
      expect([path, await status(guest(path, form))]).toEqual([path, 404]);
    }
    expect(await status(guest(api(closedSession), { to: 'owner-mac/secret', body: 'x' }))).toBe(404);

    // 自分の端末は足せる。参加させられるのは、自分の端末だけ
    const theirs = await machine(GUEST, 'guest-mac', 'app');
    await guest(`${api(joined)}/members`, { member: 'guest-mac/app' });
    expect(
      await status(
        guest(`${api(joined)}/members`, [
          ['member', 'guest-mac/app'],
          ['member', 'owner-mac/secret'],
        ]),
      ),
    ).toBe(400);
    expect((await addresses(joined))?.sort()).toEqual(['guest-mac/app', 'owner-mac/shared']);
    // 全員への指示と、他人の端末の振る舞いは変えられない。管理者も他人のキーは受け取れない
    await admin(`${api(joined)}/rules`, {
      common: '全員への指示',
      member: 'owner-mac/shared',
      'role:owner-mac/shared': '元',
    });
    await guest(`${api(joined)}/rules`, {
      common: '書き換え',
      member: 'owner-mac/shared',
      'role:owner-mac/shared': '乗っ取り',
    });
    // 参加していないプロジェクトの選択肢は返さない
    const choices = { models: [{ value: 'm1', name: 'm1' }], efforts: [] };
    mine.client.send({ type: 'options', project: 'secret', options: choices });
    mine.client.send({ type: 'options', project: 'shared', options: choices });
    await mine.client.peers();
    expect(Object.keys((await json<ChatView>(guest(api(joined)))).current?.options ?? {})).toEqual([
      'owner-mac/shared',
    ]);
    const rules = await text(admin(api(joined)));
    expect(rules).toContain('全員への指示');
    expect(rules).not.toContain('書き換え');
    expect(rules).not.toContain('乗っ取り');
    expect(await status(admin('/admin/api/machines/guest-mac/rekey', {}))).toBe(404);

    // 端末の経路：宛先の一覧は、自分の端末と一緒の参加者だけ
    expect((await theirs.client.peers()).map((p) => p.address).sort()).toEqual(['guest-mac/app', 'owner-mac/shared']);
    const refused = async (to: string, session: string | null) => {
      theirs.client.send({ type: 'send', ref: 'r', from: '@cli', to, body: 'x', cause: null, files: [], session });
      return (await theirs.client.expect('error')).message;
    };
    await admin('/admin/api/machines/owner-mac/reach', { reach: 'on' });
    await guest('/admin/api/machines/guest-mac/reach', { reach: 'on' });
    expect(await refused('owner-mac/shared', null)).toContain('セッションの中でだけ');
    expect(await refused('owner-mac/secret', idOf(closedSession))).toContain('そのセッションはありません');
    const download = await fetch(`${hub.origin}/v1/files/${file.id}`, {
      headers: { Authorization: `Bearer ${theirs.key}` },
    });
    expect(download.status).toBe(404);

    // 共有のセッションへは送れて、受ける側には、誰の依頼かが伝わる
    const session = api(await created(guest(api(joined), {})));
    await guest(session, { to: 'owner-mac/shared', body: '画面からの依頼' });
    const fromScreen = await mine.client.delivered();
    expect(fromScreen).toMatchObject({ from: '@owner', person: 'ゲスト', body: '画面からの依頼' });
    // 画面の値には、人のログインの名前（メールアドレス）を出さない
    expect(await text(admin(`/admin/api/messages/${fromScreen.id}`))).not.toContain(GUEST);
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
    const seen = async (viewer: As) => (await json<ChatLiveView>(viewer(`${session}/live`))).thread.messages;
    const labels = (await seen(admin)).map((m) => m.fromLabel);
    expect(labels).toContain('ゲスト');
    expect(labels).toContain('guest-mac/@cli（ゲスト）');
    // 自分の指示だけが、自分のものになる
    expect((await seen(guest)).find((m) => m.body === '画面からの依頼')?.mine).toBe(true);
    expect((await seen(admin)).find((m) => m.body === '画面からの依頼')?.mine).toBe(false);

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
    await admin('/admin/api/people/remove', { email: GUEST });
    expect(await status(guest('/admin/chat'))).toBe(403);
    expect(await theirs.client.closed).toBe(4001);
    expect(await addresses(joined)).not.toContain('guest-mac/app');
    // 失効した端末の名前は、別の人が使えない（過去の依頼が、名前で残っている）
    expect(await status(admin('/admin/api/machines', { name: 'guest-mac' }))).toBe(409);
  });

  it('招待を外すと、その人が始めた、他人の端末どうしの受け渡しも取り消す', async () => {
    const email = 'third@example.com';
    const member = as(email);
    const joined = await workspace('起点');
    await join(member, '三人目', joined);

    const a = await machine(OWNER, 'chain-a', 'app');
    const b = await machine(OWNER, 'chain-b', 'app');
    await admin(`${api(joined)}/members`, [
      ['member', 'chain-a/app'],
      ['member', 'chain-b/app'],
    ]);
    const session = api(await created(member(api(joined), {})));
    await member(`${session}/talk`, { talk: 'on' });
    await member(session, { to: 'chain-a/app', body: '始める' });
    const started = await a.client.delivered();
    await a.client.done(started.id, true, '@chain-b/app 続けて');
    const passed = await b.client.delivered();

    await admin('/admin/api/people/remove', { email });
    expect(await b.client.expect('cancel')).toMatchObject({ id: passed.id });
  });

  it('参加やワークスペースを外すと、その先の受け渡しと履歴の読み取りが止まる', async () => {
    const email = 'second@example.com';
    const member = as(email);
    const joined = await workspace('受け渡し');
    await join(member, '二人目', joined);

    const first = await machine(OWNER, 'relay-mac', 'one', 'two');
    const theirs = await machine(email, 'second-mac', 'app');
    await admin(`${api(joined)}/members`, [
      ['member', 'relay-mac/one'],
      ['member', 'relay-mac/two'],
    ]);
    await member(`${api(joined)}/members`, { member: 'second-mac/app' });
    const session = api(await created(member(api(joined), {})));
    await member(`${session}/talk`, { talk: 'on' });

    // 二人目が始めた受け渡しは、外した後に進まない
    await member(session, { to: 'relay-mac/one', body: '始める' });
    const started = await first.client.delivered();
    // 参加から外れた宛先の回答は、転送しない
    await admin(`${api(joined)}/members`, [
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
    expect(await text(member('/admin/api/projects/second-mac/app'))).toContain('端末あて');
    await admin('/admin/api/people/workspaces', { email });
    const detail = await text(member('/admin/api/projects/second-mac/app'));
    expect(detail).not.toContain('端末あて');
    expect(await status(member(session))).toBe(404);
  });

  it('管理者の鍵は、招待した人には発行も取り消しもできない', async () => {
    const email = 'nokey@example.com';
    await join(as(email), '鍵なし', await workspace('鍵'));
    expect(await status(as(email)('/admin/api/admin-keys', { name: 'x' }))).toBe(404);
    expect(await status(as(email)('/admin/admin-keys'))).toBe(404);
    expect(await status(as(email)(`/admin/api/admin-keys/${'0'.repeat(64)}/delete`, {}))).toBe(404);
    expect((await json<OverviewData>(as(email)('/admin/api'))).overview.adminKeys).toBeNull();
  });

  it('「あとで」の依頼は配らず、受信箱は見える人だけが扱える', async () => {
    const owner = await machine(OWNER, 'box-mac', 'app');
    const joined = await workspace('受信');
    await admin(`${api(joined)}/members`, { member: 'box-mac/app' });
    const session = api(await created(admin(api(joined), {})));
    await admin(session, { to: 'box-mac/app', body: 'あとで見て', later: 'on' });
    // 次に送ったふつうの指示が、先に届く
    await admin(session, { to: 'box-mac/app', body: 'すぐ' });
    const now = await owner.client.delivered();
    expect(now.body).toBe('すぐ');
    const live = await json<ChatLiveView>(admin(`${session}/live`));
    expect(live.thread.pending.map((p) => p.phase)).toContain('held');

    const rows = async (viewer: As) => (await json<InboxData>(viewer('/admin/api/inbox'))).rows;
    const held = (await rows(admin)).find((r) => r.excerpt === 'あとで見て');
    expect(held).toBeDefined();
    const cancel = `/admin/api/inbox/${held?.id}/cancel`;

    // 招待した人には見えず、取り消せない
    const email = 'outsider@example.com';
    const member = as(email);
    await join(member, 'よその人', await workspace('よそ'));
    expect((await rows(member)).map((r) => r.excerpt)).not.toContain('あとで見て');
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
    expect(await status(admin(session, { to: 'box-mac/app', body: 'まだ届く' }))).toBe(200);

    await admin(cancel, {});
    expect(await take(owner.key)).toBe(404);
    expect((await rows(admin)).find((r) => r.id === held?.id)?.status).toBe('cancelled');
  });
});
