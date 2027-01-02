// アーティファクトのアプリから使う共有ファイル（F31）：開いている人の権限のままで、そのワークスペースのものだけ
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

const login = (email: string) => ({
  'Cf-Access-Jwt-Assertion': access.token({ aud: [AUDIENCE], email }),
  Origin: hub.origin,
});
const get = (email: string, path: string) =>
  fetch(`${hub.origin}${path}`, { redirect: 'manual', headers: login(email) });
const post = (email: string, path: string, body: BodyInit) =>
  fetch(`${hub.origin}${path}`, { method: 'POST', redirect: 'manual', headers: login(email), body });

/** ワークスペースに、アーティファクトを 1 件 */
async function room(name: string) {
  const made = await post(OWNER, '/admin/api/chat', new URLSearchParams({ name }));
  const workspace = ((await made.json()) as { to: string }).to.split('/').at(-1) ?? '';
  const form = new FormData();
  form.set('workspace', workspace);
  form.set('name', 'app');
  form.set('file', new File(['<p>app</p>'], 'app.html', { type: 'text/html' }));
  const added = (await (await post(OWNER, '/admin/api/artifacts', form)).json()) as { to: string };
  return { workspace, files: `${added.to}/files` };
}

async function upload(email: string, name: string, content: BodyInit): Promise<string> {
  const res = await post(email, `/admin/files?name=${encodeURIComponent(name)}`, content);
  const uploaded: { id: string } = await res.json();
  return uploaded.id;
}

/** 画面の橋渡しと同じ：上げてから、アーティファクトの口で保存する */
async function save(email: string, files: string, name: string, base: number | null, content: BodyInit = 'a,b') {
  const file = await upload(email, name, content);
  const res = await post(email, files, JSON.stringify({ name, file, base }));
  return { status: res.status, body: await res.json() };
}

const content = (email: string, files: string, name: string) =>
  get(email, `${files}/content?name=${encodeURIComponent(name)}`);

describe('アーティファクトの共有ファイル', () => {
  it('使えるワークスペースのものだけを、招待した人も読み書きできる', async () => {
    const joined = await room('一緒');
    const closed = await room('よそ');
    const asked = new URLSearchParams({ workspace: joined.workspace });
    const { link } = (await (await post(OWNER, '/admin/api/people/invite', asked)).json()) as { link: string };
    await post(GUEST, new URL(link).pathname, new URLSearchParams({ name: '客' }));
    const people = (await (await get(OWNER, '/admin/api/people')).json()) as { invites: { id: string }[] };
    await post(OWNER, '/admin/api/people/approve', new URLSearchParams({ invite: people.invites[0]?.id ?? '' }));
    expect((await save(OWNER, closed.files, 'secret.csv', null)).status).toBe(200);

    expect(await save(GUEST, joined.files, 'data.csv', null, 'x,1')).toEqual({ status: 200, body: { version: 1 } });
    expect(await (await get(GUEST, joined.files)).json()).toMatchObject({
      files: [{ name: 'data.csv', version: 1, size: 3, type: expect.any(String), updatedAt: expect.any(Number) }],
    });
    const read = await content(GUEST, joined.files, 'data.csv');
    expect([read.status, read.headers.get('X-Shared-Version'), await read.text()]).toEqual([200, '1', 'x,1']);
    // 別のワークスペースの名前は、このアーティファクトからは見つからない
    expect((await content(GUEST, joined.files, 'secret.csv')).status).toBe(404);

    // 見えないワークスペースのアーティファクトを通しては、何もできない
    expect((await get(GUEST, closed.files)).status).toBe(404);
    const denied = await content(GUEST, closed.files, 'secret.csv');
    expect([denied.status, (await denied.text()).includes('a,b')]).toEqual([404, false]);
    expect((await save(GUEST, closed.files, 'secret.csv', 1, 'overwritten')).status).toBe(404);
    expect(await (await content(OWNER, closed.files, 'secret.csv')).text()).toBe('a,b');
  });

  it('名前がない・大きすぎる・版の衝突は、理由を返して断る', async () => {
    const { files } = await room('失敗');
    const reason = async (res: Response) => {
      const answer: { message: string } = await res.json();
      return [res.status, answer.message];
    };
    expect(await reason(await content(OWNER, files, 'none.csv'))).toEqual([404, 'その名前の共有ファイルはありません']);

    await save(OWNER, files, 'big.bin', null, new Uint8Array(20 * 1024 * 1024 + 1));
    expect(await reason(await content(OWNER, files, 'big.bin'))).toEqual([413, expect.stringContaining('20MB')]);

    await save(OWNER, files, 'doc.txt', null, 'one');
    expect(await save(OWNER, files, 'doc.txt', null, 'two')).toMatchObject({ status: 409 });
    await save(OWNER, files, 'doc.txt', 1, 'two');
    expect(await save(OWNER, files, 'doc.txt', 1, 'stale')).toMatchObject({
      status: 409,
      body: { message: expect.stringContaining('版 2') },
    });
    expect(await (await content(OWNER, files, 'doc.txt')).text()).toBe('two');
  });
});
