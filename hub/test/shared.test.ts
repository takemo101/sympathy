// 共有ファイル（F31）：版と衝突、残り続けること、見える範囲、本文の `#<名前>` の添付
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type FileRef, LIMITS } from '../../shared/protocol.ts';
import type { FilesData } from '../src/api/files.ts';
import type { Env } from '../src/env.ts';
import type { SharedFile } from '../src/hub-types.ts';
import { TestHub } from './support.ts';

let hub: TestHub;
beforeAll(async () => {
  hub = await TestHub.start();
});
afterAll(async () => {
  await hub.close();
});

const storage = () => hub.server.getWorker().getDurableObjectStorage('HUB', { name: 'hub' });
const inBucket = async (id: string): Promise<boolean> =>
  (await (await hub.server.getWorker<Env>().getEnv()).FILES.head(id)) !== null;

const bearer = (key: string): Record<string, string> => ({ Authorization: `Bearer ${key}` });

async function upload(key: string, name: string, content = 'data', project = 'app'): Promise<FileRef> {
  const res = await fetch(`${hub.origin}/v1/files?${new URLSearchParams({ project, name }).toString()}`, {
    method: 'POST',
    headers: bearer(key),
    body: content,
  });
  if (res.status !== 201) throw new Error(`upload failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as FileRef;
}

const download = (key: string, id: string) => fetch(`${hub.origin}/v1/files/${id}`, { headers: bearer(key) });

async function api(key: string, path: string, body?: unknown) {
  const res = await fetch(`${hub.origin}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...bearer(key), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

/** 参加者が `app`（送る側）と `lib` の 2 台で、端末どうしの会話を許したセッションが 1 つ */
async function room() {
  const a = await hub.machine('app');
  const b = await hub.machine('lib');
  const app = `${a.name}/app`;
  const lib = `${b.name}/lib`;
  const ws = await movedTo(hub.admin('/admin/api/chat', { name: 'ws' }));
  await hub.admin(`${apiOf(ws)}/members`, [
    ['member', app],
    ['member', lib],
  ]);
  const path = await movedTo(hub.admin(apiOf(ws), { title: 'topic' }));
  await hub.admin(`${apiOf(path)}/talk`, { talk: 'on' });
  const [, , , workspace = '', session = ''] = path.split('/');
  return { a, b, app, lib, workspace, session, path };
}

/** 操作の後の移動先（画面の path） */
const movedTo = async (res: Promise<Response>): Promise<string> =>
  ((await (await res).json()) as { to?: string }).to ?? '';

/** 画面の path に対応する、値と操作の口 */
const apiOf = (path: string): string => path.replace('/admin', '/admin/api');

/** `app` として上げて、版を保存する */
async function save(key: string, workspace: string, name: string, base: number | null, content = 'data') {
  const file = await upload(key, name, content, '@cli');
  return { file, ...(await api(key, '/v1/shared', { workspace, name, file: file.id, base })) };
}

const list = async (key: string, workspace: string) =>
  (await api(key, `/v1/shared?workspace=${workspace}`)).body.files as SharedFile[];

const instruct = (path: string, to: string, body: string, files: string[] = []) =>
  hub.admin(apiOf(path), [['to', to], ['body', body], ...files.map((id): [string, string] => ['file', id])]);

describe('版', () => {
  it('作って版を足す。元の版が違えば 409 で、上げたファイルは捨てる', async () => {
    const { a, workspace } = await room();
    const first = await save(a.key, workspace, 'design.md', null, 'one');
    expect([first.status, first.body]).toEqual([201, { version: 1 }]);
    const second = await save(a.key, workspace, 'design.md', 1, 'two!');
    expect([second.status, second.body]).toEqual([201, { version: 2 }]);

    for (const base of [null, 1]) {
      const late = await save(a.key, workspace, 'design.md', base, 'late');
      expect([base, late.status, late.body.error]).toEqual([base, 409, 'conflict']);
      expect(await inBucket(late.file.id)).toBe(false);
      expect((await download(a.key, late.file.id)).status).toBe(404);
    }
    expect((await save(a.key, workspace, 'missing.md', 3)).status).toBe(409);

    expect(await list(a.key, workspace)).toMatchObject([
      { name: 'design.md', version: 2, fileId: second.file.id, size: 4, by: `${a.name}/@cli` },
    ]);
    const got = await api(a.key, `/v1/shared/file?workspace=${workspace}&name=design.md`);
    expect(got.body).toEqual({
      name: 'design.md',
      version: 2,
      file: { id: second.file.id, name: 'design.md', size: 4, type: 'text/markdown; charset=utf-8', version: 2 },
    });
    expect(await (await download(a.key, second.file.id)).text()).toBe('two!');
    expect((await api(a.key, `/v1/shared/file?workspace=${workspace}&name=other.md`)).status).toBe(404);
  });

  it('名前の違うファイルは保存せず、版にしたファイルは使い回せない', async () => {
    const { a, workspace } = await room();
    const other = await upload(a.key, 'other.txt', 'x', '@cli');
    const wrong = await api(a.key, '/v1/shared', { workspace, name: 'a.txt', file: other.id, base: null });
    expect(wrong.status).toBe(400);
    expect(await inBucket(other.id)).toBe(false);

    const { file } = await save(a.key, workspace, 'a.txt', null);
    const again = await api(a.key, '/v1/shared', { workspace, name: 'a.txt', file: file.id, base: 1 });
    expect(again.status).toBe(400);
    expect(await inBucket(file.id)).toBe(true);
    expect(await list(a.key, workspace)).toMatchObject([{ version: 1 }]);
  });

  it('macOS の分かれた濁点（NFD）の名前は、打った名前（NFC）と同じものになる', async () => {
    const { a, workspace } = await room();
    const decomposed = 'ロゴ.md'.normalize('NFD');
    const first = await save(a.key, workspace, decomposed, null);
    expect(first.status).toBe(201);
    expect((await list(a.key, workspace)).map((f) => f.name)).toEqual(['ロゴ.md'.normalize('NFC')]);
    // 見た目が同じ名前を、別のファイルにしない
    expect((await save(a.key, workspace, 'ロゴ.md'.normalize('NFC'), null)).status).toBe(409);
    const query = new URLSearchParams({ workspace, name: decomposed }).toString();
    expect((await api(a.key, `/v1/shared/file?${query}`)).status).toBe(200);
  });

  it('古い版は残す数を超えたら捨てる', async () => {
    const { a, workspace } = await room();
    const ids: string[] = [];
    for (let base = 0; base <= LIMITS.sharedVersions; base += 1) {
      const saved = await save(a.key, workspace, 'log.txt', base === 0 ? null : base);
      expect(saved.status).toBe(201);
      ids.push(saved.file.id);
    }
    const rows = await (await storage()).exec<{ n: number; oldest: number }>(
      'SELECT COUNT(*) AS n, MIN(version) AS oldest FROM shared_versions WHERE workspace = ?',
      workspace,
    );
    expect(rows).toEqual([{ n: LIMITS.sharedVersions, oldest: 2 }]);
    expect([await inBucket(ids[0] ?? ''), await inBucket(ids[1] ?? '')]).toEqual([false, true]);
  });
});

describe('残り続ける', () => {
  it('30 日を過ぎても、セッションを消しても残り、添付の一覧にも削除にも出ない', async () => {
    const { a, b, lib, workspace, session, path } = await room();
    const { file } = await save(a.key, workspace, 'kept.md', null, 'kept');
    await instruct(path, lib, 'read #kept.md');
    await b.client.delivered();
    await (await storage()).exec('UPDATE files SET created_at = 0 WHERE id = ?', file.id);

    const listed = async () =>
      ((await (await hub.admin('/admin/api/files')).json()) as FilesData).files.map((f) => f.id);
    expect(await listed()).not.toContain(file.id);
    expect((await hub.admin(`/admin/api/files/${file.id}/delete`, {})).status).toBe(404);
    await hub.admin(`/admin/api/chat/${workspace}/${session}/delete`, {});
    expect((await hub.admin(`/admin/api/chat/${workspace}/${session}`)).status).toBe(404);
    expect(await (await download(a.key, file.id)).text()).toBe('kept');

    // ワークスペースを消すと、版もなくなる
    await hub.admin(`/admin/api/chat/${workspace}/delete`, {});
    await vi.waitFor(async () => expect(await inBucket(file.id)).toBe(false));
    expect((await download(a.key, file.id)).status).toBe(404);
  });
});

describe('見える範囲', () => {
  it('参加していない端末は読めず、保存した分も残らない。消せるのは管理者だけ', async () => {
    const { a, workspace, session } = await room();
    const { file } = await save(a.key, workspace, 'secret.md', null, 'secret');

    // 許可のない端末は、CLI でワークスペースを指定できず、参加していないセッションも使えない
    const out = await hub.addMachine(false);
    (await hub.open(out.key)).send({
      type: 'register',
      version: '0.1.0',
      projects: [{ name: 'app', agent: 'claude', access: 'read', description: '' }],
      active: [],
    });
    await vi.waitFor(async () =>
      expect(await (await storage()).exec('SELECT name FROM projects WHERE machine = ?', out.name)).toHaveLength(1),
    );
    for (const scope of [`workspace=${workspace}`, `session=${session}&project=app`]) {
      expect((await api(out.key, `/v1/shared?${scope}`)).status).toBe(404);
      expect((await api(out.key, `/v1/shared/file?${scope}&name=secret.md`)).status).toBe(404);
    }
    const mine = await upload(out.key, 'secret.md', 'mine');
    const saved = await api(out.key, '/v1/shared', {
      session,
      project: 'app',
      name: 'secret.md',
      file: mine.id,
      base: 1,
    });
    expect(saved.status).toBe(404);
    expect(await inBucket(mine.id)).toBe(false);
    // 他の端末が上げたファイルは、版にも、捨てる対象にもならない
    const theirs = await upload(a.key, 'theirs.md', 'x', '@cli');
    await api(out.key, '/v1/shared', { workspace, name: 'theirs.md', file: theirs.id, base: null });
    expect(await inBucket(theirs.id)).toBe(true);
    expect(await list(a.key, workspace)).toMatchObject([{ name: 'secret.md', version: 1, fileId: file.id }]);

    const env = await hub.server.getWorker<Env>().getEnv();
    const remote = env.HUB.get(env.HUB.idFromName('hub'));
    const stranger = 'stranger@example.com';
    expect(await remote.sharedList(stranger, workspace)).toBeNull();
    expect(await remote.sharedVersions(stranger, workspace, 'secret.md')).toBeNull();
    expect(await remote.mayDownload(stranger, file.id)).toBe(false);
    expect(await remote.deleteShared(stranger, workspace, 'secret.md')).toBe(false);

    const admin = ((await (await hub.admin('/admin/api/admin-keys', { name: 'cli' })).json()) as { key?: string }).key;
    expect(admin).toBeDefined();
    expect((await api(admin ?? '', `/v1/admin/shared?workspace=${workspace}`)).body).toMatchObject({
      files: [{ name: 'secret.md' }],
    });
    expect((await api(admin ?? '', '/v1/admin/shared/delete', { workspace, name: 'secret.md' })).status).toBe(200);
    expect(await list(a.key, workspace)).toEqual([]);
    expect(await inBucket(file.id)).toBe(false);
    expect((await api(admin ?? '', '/v1/admin/shared/delete', { workspace, name: 'secret.md' })).status).toBe(404);
  });
});

describe('画面の口', () => {
  const saveByScreen = (workspace: string, name: string, file: string, base: string) =>
    hub.admin(`/admin/api/shared?workspace=${workspace}`, { name, file, base });
  const byOwner = async (name: string, content: string): Promise<string> => {
    const res = await fetch(`${hub.origin}/admin/files?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { Cookie: await hub.login(), Origin: hub.origin },
      body: content,
    });
    return ((await res.json()) as FileRef).id;
  };

  it('追加・新しい版・版の一覧・削除。元の版が違えば 409 と理由を返す', async () => {
    const { workspace } = await room();
    const view = async (query = '') =>
      ((await (await hub.admin(`/admin/api/files?workspace=${workspace}${query}`)).json()) as FilesData).shared;

    expect((await saveByScreen(workspace, 'plan.md', await byOwner('plan.md', 'one'), '')).status).toBe(200);
    expect((await saveByScreen(workspace, 'plan.md', await byOwner('plan.md', 'two'), '1')).status).toBe(200);
    const late = await saveByScreen(workspace, 'plan.md', await byOwner('plan.md', 'late'), '1');
    expect(late.status).toBe(409);
    expect(((await late.json()) as { error: string }).error).toMatch(/^plan\.md：/);
    const bad = await saveByScreen(workspace, 'plan.md', 'x', '-1');
    expect([bad.status, await bad.json()]).toEqual([400, { error: '指定が正しくありません' }]);

    expect(await view()).toMatchObject({ files: [{ name: 'plan.md', version: 2 }], history: null });
    expect((await view('&history=plan.md'))?.history?.versions.map((v) => v.version)).toEqual([2, 1]);

    const removed = await hub.admin(`/admin/api/shared/delete?workspace=${workspace}`, { name: 'plan.md' });
    expect(removed.status).toBe(200);
    expect(await view()).toMatchObject({ files: [] });
  });
});

describe('本文の #<名前>', () => {
  it('画面の指示とエージェントの送信に、そのときの最新の版を添える', async () => {
    const { a, b, app, lib, workspace, path } = await room();
    await save(a.key, workspace, '設計 メモ.md', null);
    const latest = await save(a.key, workspace, '設計 メモ.md', 1, 'newer');
    const expected = [
      {
        id: latest.file.id,
        name: '設計 メモ.md',
        size: 5,
        type: 'text/markdown; charset=utf-8',
        version: 2,
      },
    ];

    await instruct(path, app, '#設計 メモ.md を直して');
    const asked = await a.client.delivered();
    expect(asked.files).toEqual(expected);
    const sent = await a.client.request('app', lib, '確認して #設計 メモ.md', asked.id);
    const delivered = await b.client.delivered();
    expect([delivered.id, delivered.files]).toEqual([sent, expected]);

    // 回答の中の呼びかけで届く依頼にも添える（この処理で送った相手には重ねて届けないので、別の指示で確かめる）
    await b.client.done(delivered.id);
    await a.client.delivered();
    await a.client.done(asked.id);
    await instruct(path, app, '相手にも頼んで');
    const again = await a.client.delivered();
    await a.client.done(again.id, true, `@${lib} #設計 メモ.md を見て`);
    expect((await b.client.delivered()).files).toEqual(expected);
  });

  it('添付と合わせて上限を超えれば、送らない', async () => {
    const { a, b, app, lib, workspace, path } = await room();
    await save(a.key, workspace, 'spec.md', null);
    const own: FileRef[] = [];
    for (let i = 0; i < LIMITS.files; i += 1) own.push(await upload(a.key, `f${i}.txt`));
    const ids = own.map((f) => f.id);

    await instruct(path, app, 'go');
    const asked = await a.client.delivered();
    expect(await a.client.rejected('app', lib, 'see #spec.md', asked.id, ids)).toBe('too_large');

    const cookie = await hub.login();
    const screen: string[] = [];
    for (let i = 0; i < LIMITS.files; i += 1) {
      const res = await fetch(`${hub.origin}/admin/files?name=s${i}.txt`, {
        method: 'POST',
        headers: { Cookie: cookie, Origin: hub.origin },
        body: 'x',
      });
      screen.push(((await res.json()) as FileRef).id);
    }
    await instruct(path, lib, 'see #spec.md', screen);
    // 次に届くのは peers の応答で、その前に配達はない
    await b.client.peers();
  });
});
