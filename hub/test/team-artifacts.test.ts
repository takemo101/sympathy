// 招待した人も使うハブ（F20）：共有アーティファクトを、誰が読み書きできて、何を許すか
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestHub } from './support.ts';
import { type Access, AUDIENCE, idOf, linkOf, OWNER, startTeamHub, status, teamHelpers, text } from './team-support.ts';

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
