import { type ClientRequest, request as httpRequest, type IncomingMessage } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type FileRef, LIMITS, OWNER } from '../../shared/protocol.ts';
import type { FilesData } from '../src/api/files.ts';
import type { Env } from '../src/env.ts';
import type { ChatLiveView } from '../src/hub-types.ts';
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
const uploadPath = (name: string, project = 'app') => `/v1/files?${new URLSearchParams({ project, name }).toString()}`;

const post = (key: string, name: string, content = 'data', project = 'app') =>
  fetch(`${hub.origin}${uploadPath(name, project)}`, { method: 'POST', headers: bearer(key), body: content });

async function upload(key: string, name: string, content = 'data', project = 'app'): Promise<FileRef> {
  const res = await post(key, name, content, project);
  if (res.status !== 201) throw new Error(`upload failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as FileRef;
}

const download = (key: string, id: string, headers: Record<string, string> = {}) =>
  fetch(`${hub.origin}/v1/files/${id}`, { headers: { ...bearer(key), ...headers } });

/** ヘッダーだけを送り、本文は呼び出し元が送る POST */
function openUpload(key: string, headers: Record<string, string>) {
  const answer = Promise.withResolvers<{ status: number; error: string }>();
  const req: ClientRequest = httpRequest(
    `${hub.origin}${uploadPath('slow.bin')}`,
    { method: 'POST', headers: { ...bearer(key), ...headers } },
    (res: IncomingMessage) => {
      let text = '';
      res.on('data', (chunk) => {
        text += String(chunk);
      });
      res.on('end', () =>
        answer.resolve({ status: res.statusCode ?? 0, error: (JSON.parse(text) as { error: string }).error }),
      );
    },
  );
  req.on('error', answer.reject);
  return { req, answer: answer.promise };
}

/** 上限まで `room` バイトを残して、別の送信で埋まっていることにする */
async function fill(room: number): Promise<() => Promise<void>> {
  const db = await storage();
  const [{ used } = { used: 0 }] = await db.exec<{ used: number }>('SELECT COALESCE(SUM(size), 0) AS used FROM files');
  await db.exec(
    `INSERT INTO files (id, name, size, type, machine, project, created_at, ready)
     VALUES ('filler', 'filler', ?, 'x', 'none', 'none', ?, 1)`,
    LIMITS.storage - Number(used) - room,
    Date.now(),
  );
  return async () => {
    await db.exec("DELETE FROM files WHERE id = 'filler'");
  };
}

/** 操作の後の移動先（画面の path） */
const movedTo = async (res: Promise<Response>): Promise<string> =>
  ((await (await res).json()) as { to?: string }).to ?? '';

/** 画面の path に対応する、値と操作の口 */
const apiOf = (path: string): string => path.replace('/admin', '/admin/api');

const json = async <T>(path: string): Promise<T> => (await hub.admin(apiOf(path))).json() as Promise<T>;

const filesAt = async (path = '/admin/files') => (await json<FilesData>(path)).files.map((f) => f.name);

const liveOf = async (path: string) => (await json<ChatLiveView>(`${path}/live`)).thread;

/** 参加者が `app` の 1 台で、セッションが 1 つ */
async function room() {
  const a = await hub.machine('app');
  const app = `${a.name}/app`;
  const ws = await movedTo(hub.admin('/admin/api/chat', { name: 'ws' }));
  await hub.admin(`${apiOf(ws)}/members`, [['member', app]]);
  const path = await movedTo(hub.admin(apiOf(ws), { title: 'topic' }));
  return { a, app, path };
}

/** 画面と同じ形で、持ち主が添付を上げる */
async function ownerUpload(name: string, content = 'data', headers: Record<string, string> = {}) {
  const cookie = await hub.login();
  return fetch(`${hub.origin}/admin/files?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { Cookie: cookie, Origin: hub.origin, ...headers },
    body: content,
  });
}

describe('ワークスペース・セッションごとの一覧', () => {
  it('その範囲の発言に添えたファイルと履歴だけを出す', async () => {
    const { app, path } = await room();
    const ws = path.slice(0, path.lastIndexOf('/'));
    const other = await movedTo(hub.admin(apiOf(ws), { title: 'other' }));
    const file = (await (await ownerUpload('scoped-only.txt')).json()) as FileRef;
    await ownerUpload('never-sent.txt');
    await hub.admin(apiOf(path), [
      ['to', app],
      ['body', 'with file'],
      ['file', file.id],
    ]);

    const query = (at: string) => {
      const [, , , workspace = '', session] = at.split('/');
      return `?workspace=${workspace}${session === undefined ? '' : `&session=${session}`}`;
    };
    const history = async (at: string) => (await json<{ messages: unknown[] }>(`/admin/messages${query(at)}`)).messages;
    // 会話の右のパネルにも、そのセッションのファイルだけが出る
    expect((await liveOf(path)).files.map((f) => f.name)).toEqual(['scoped-only.txt']);
    for (const at of [ws, path]) {
      expect(await filesAt(`/admin/files${query(at)}`)).toEqual(['scoped-only.txt']);
      expect(await history(at)).toHaveLength(1);
    }
    expect(await filesAt(`/admin/files${query(other)}`)).toEqual([]);
    expect(await history(other)).toHaveLength(0);
    expect((await hub.admin('/admin/api/files?workspace=nothing')).status).toBe(404);
    expect((await hub.admin(`/admin/api/messages${query(ws)}&session=nothing`)).status).toBe(404);
    // 絞り込んだ一覧からも消せる
    expect((await hub.admin(`/admin/api/files/${file.id}/delete${query(path)}`, {})).status).toBe(200);
    expect(await filesAt(`/admin/files${query(path)}`)).toEqual([]);
  });
});

describe('認証', () => {
  it('キーなし・誤ったキー・失効したキーは、送ることも取ることもできない', async () => {
    const { key, name } = await hub.machine('app');
    const file = await upload(key, 'a.txt', 'secret');
    for (const headers of [{}, bearer('wrong'), { Authorization: key }] as Record<string, string>[]) {
      const sent = await fetch(`${hub.origin}${uploadPath('b.txt')}`, { method: 'POST', headers, body: 'x' });
      expect(sent.status).toBe(401);
      const got = await fetch(`${hub.origin}/v1/files/${file.id}`, { headers });
      expect(got.status).toBe(401);
      expect(await got.text()).not.toContain('secret');
    }
    expect((await download(key, file.id)).status).toBe(200);

    await hub.admin(`/admin/api/machines/${name}/revoke`, {});
    expect((await download(key, file.id)).status).toBe(401);
    expect((await post(key, 'c.txt')).status).toBe(401);
  });

  it('画面の送受信は、ログインと同じ Origin が要る', async () => {
    const before = await filesAt();
    const anonymous = await fetch(`${hub.origin}/admin/files?name=x.txt`, {
      method: 'POST',
      redirect: 'manual',
      headers: { Origin: hub.origin },
      body: 'x',
    });
    expect([anonymous.status, anonymous.headers.get('Location')]).toEqual([303, '/admin/login']);
    expect((await ownerUpload('x.txt', 'x', { Origin: 'https://evil.example' })).status).toBe(403);
    expect(await filesAt()).toEqual(before);

    const { id } = (await (await ownerUpload('mine.txt', 'x')).json()) as FileRef;
    const res = await hub.request(`/admin/files/${id}`);
    expect([res.status, res.headers.get('Location')]).toEqual([303, '/admin/login']);
  });

  it('登録していないプロジェクトと、持ち主を名乗る送信と、使えない名前は断る', async () => {
    const { key } = await hub.machine('app');
    for (const project of ['other', OWNER, '']) {
      const res = await post(key, 'a.txt', 'x', project);
      expect([project, res.status, await res.json()]).toEqual([
        project,
        400,
        expect.objectContaining({ error: 'unknown_project' }),
      ]);
    }
    expect((await post(key, 'a.txt', 'x', '@cli')).status).toBe(201);
    for (const name of ['../a', 'a/b', '.env', 'a\nb', '']) {
      expect([name, (await post(key, name)).status]).toEqual([name, 400]);
    }
  });
});

describe('上限', () => {
  it('1 ファイルの上限を超えれば 413、長さのない本文は 411', async () => {
    const { key } = await hub.machine('app');
    const big = new Uint8Array(LIMITS.file + 1);
    const over = await fetch(`${hub.origin}${uploadPath('big.bin')}`, {
      method: 'POST',
      headers: bearer(key),
      body: big,
    });
    expect([over.status, await over.json()]).toEqual([413, expect.objectContaining({ error: 'too_large' })]);
    const fit = await fetch(`${hub.origin}${uploadPath('fit.bin')}`, {
      method: 'POST',
      headers: bearer(key),
      body: big.subarray(1),
    });
    expect(fit.status).toBe(201);

    const chunked = openUpload(key, { 'Transfer-Encoding': 'chunked' });
    chunked.req.end('abc');
    expect(await chunked.answer).toEqual({ status: 411, error: 'length_required' });
  });

  it('保存し終える前の送信も数え、同時に送っても合計の上限を超えない', async () => {
    const { key } = await hub.machine('app');
    const empty = await fill(10);
    try {
      const slow = openUpload(key, { 'Content-Length': '8' });
      slow.req.write('1234');
      const reserved = "SELECT id FROM files WHERE name = 'slow.bin' AND ready = 0";
      await vi.waitFor(async () => expect(await (await storage()).exec(reserved)).toHaveLength(1));

      const second = await post(key, 'b.bin', '12345678');
      expect([second.status, await second.json()]).toEqual([507, expect.objectContaining({ error: 'storage_full' })]);

      slow.req.end('5678');
      expect((await slow.answer).status).toBe(201);
      // ちょうど上限までは入る
      expect((await post(key, 'c.bin', '12')).status).toBe(201);
      expect((await post(key, 'd.bin', '1')).status).toBe(507);
    } finally {
      await empty();
    }
  });

  it('途中で切れた送信の予約は戻る', async () => {
    const { key } = await hub.machine('app');
    const broken = openUpload(key, { 'Content-Length': '1000' });
    broken.answer.catch(() => {});
    broken.req.write('partial');
    const reserved = "SELECT id FROM files WHERE name = 'slow.bin' AND ready = 0";
    await vi.waitFor(async () => expect(await (await storage()).exec(reserved)).toHaveLength(1));
    broken.req.destroy();
    await vi.waitFor(async () => expect(await (await storage()).exec(reserved)).toHaveLength(0));
  });
});

describe('配信', () => {
  it('画像・映像・音声だけを inline にし、ほかは添付。どれも何も実行させない', async () => {
    const { key } = await hub.machine('app');
    const cases = [
      ['絵 (1).PNG', 'image/png', 'inline'],
      ['clip.mp4', 'video/mp4', 'inline'],
      ['voice.mp3', 'audio/mpeg', 'inline'],
      ['page.html', 'text/html; charset=utf-8', 'attachment'],
      ['icon.svg', 'image/svg+xml', 'attachment'],
      ['note.txt', 'text/plain; charset=utf-8', 'attachment'],
      ['doc.pdf', 'application/pdf', 'attachment'],
      ['png', 'application/octet-stream', 'attachment'],
    ] as const;
    for (const [name, type, kind] of cases) {
      const file = await upload(key, name, '<script>alert(1)</script>');
      expect(file).toMatchObject({ name, type, size: 25 });
      const cookie = await hub.login();
      for (const res of [
        await download(key, file.id),
        await hub.request(`/admin/files/${file.id}`, { headers: { Cookie: cookie } }),
      ]) {
        const header = (h: string) => res.headers.get(h) ?? '';
        expect([name, res.status, header('Content-Type')]).toEqual([name, 200, type]);
        expect(header('Content-Disposition')).toMatch(new RegExp(`^${kind}; `));
        expect(header('Content-Disposition')).toContain(`filename*=UTF-8''${encodeURIComponent(name).slice(0, 6)}`);
        expect(header('X-Content-Type-Options')).toBe('nosniff');
        expect(header('Content-Security-Policy')).toContain("default-src 'none'");
        expect(header('Content-Security-Policy')).toMatch(/sandbox( allow-same-origin)?;/);
        expect(header('Content-Security-Policy')).not.toContain('script');
        expect(await res.text()).toBe('<script>alert(1)</script>');
      }
    }
  });

  it('区間の指定に応じる', async () => {
    const { key } = await hub.machine('app');
    const { id } = await upload(key, 'v.mp4', '0123456789');
    const get = async (range: string) => {
      const res = await download(key, id, { Range: range });
      return [res.status, res.headers.get('Content-Range'), await res.text()];
    };
    expect(await get('bytes=0-1')).toEqual([206, 'bytes 0-1/10', '01']);
    expect(await get('bytes=7-')).toEqual([206, 'bytes 7-9/10', '789']);
    expect(await get('bytes=-3')).toEqual([206, 'bytes 7-9/10', '789']);
    expect(await get('bytes=8-100')).toEqual([206, 'bytes 8-9/10', '89']);
    expect(await get('bytes=10-')).toEqual([416, 'bytes */10', '']);
    expect(await get('bytes=0-1,4-5')).toEqual([200, null, '0123456789']);
    expect((await download(key, 'no-such-id')).status).toBe(404);
  });
});

describe('メッセージへの添付', () => {
  it('他の機械のファイルと知らない ID は unknown_file。回答では落とすだけで、返信に自分の分が付く', async () => {
    const a = await hub.machine('app');
    const b = await hub.machine('lib');
    const lib = `${b.name}/lib`;
    const mine = await upload(a.key, 'mine.txt');
    const theirs = await upload(b.key, 'theirs.txt', 'data', 'lib');
    for (const id of [theirs.id, 'no-such-id']) {
      expect(await a.client.rejected('@cli', lib, 'see', null, [mine.id, id])).toBe('unknown_file');
    }
    await a.client.request('@cli', lib, 'see', null, [mine.id]);
    const delivered = await b.client.delivered();
    expect(delivered.files).toEqual([mine]);

    await b.client.done(delivered.id, true, 'here', [theirs.id, mine.id, 'no-such-id']);
    const reply = await a.client.delivered();
    expect(reply).toMatchObject({ kind: 'reply', body: 'here', files: [theirs] });
  });

  it('持ち主の添付は宛先に届き、本文のない回答もファイルがあれば残り、後の回の履歴に名前が出る', async () => {
    const { a, app, path } = await room();
    await hub.admin(`${apiOf(path)}/talk`, { talk: 'on' });
    const b = await hub.machine('lib');
    await hub.admin(`${apiOf(path.slice(0, path.lastIndexOf('/')))}/members`, [
      ['member', app],
      ['member', `${b.name}/lib`],
    ]);
    const owners = (await (await ownerUpload('spec.pdf')).json()) as FileRef;
    // 端末は、持ち主のファイルを自分の依頼に添えられない
    expect(await a.client.rejected('@cli', `${b.name}/lib`, 'x', null, [owners.id])).toBe('unknown_file');

    expect(
      (
        await hub.admin(apiOf(path), [
          ['to', app],
          ['body', 'read this'],
          ['file', owners.id],
        ])
      ).status,
    ).toBe(200);
    const instruction = await a.client.delivered();
    expect(instruction).toMatchObject({ from: OWNER, files: [owners] });

    const ws = path.slice(0, path.lastIndexOf('/'));
    await hub.admin(`${apiOf(ws)}/members`, [
      ['member', app],
      ['member', `${b.name}/lib`],
    ]);
    await a.client.request('app', `${b.name}/lib`, 'question', instruction.id);
    await b.client.done((await b.client.delivered()).id, true, 'answer');
    const reply = await a.client.delivered();
    const made = await upload(a.key, 'result.png');
    await a.client.done(reply.id, true, '', [made.id]);

    const replies = (await liveOf(path)).messages.flatMap((m) => m.files);
    expect(replies).toContainEqual(expect.objectContaining({ id: made.id, type: 'image/png', deleted: false }));

    expect((await hub.admin(apiOf(path), { to: `${b.name}/lib`, body: 'next' })).status).toBe(200);
    const { history } = await b.client.expect('deliver');
    expect(history.map((h) => h.body)).toContain('（添付：result.png）');
    expect(history.map((h) => h.body)).toContain('（添付：spec.pdf）\nread this');
  });

  it('他の機械のファイルは、持ち主の指示にも添えられず、何も送らない', async () => {
    const { a, app, path } = await room();
    const theirs = await upload(a.key, 'a.txt');
    const res = await hub.admin(apiOf(path), [
      ['to', app],
      ['body', 'go'],
      ['file', theirs.id],
    ]);
    expect(res.status).toBe(400);
    await a.client.peers();
  });
});

describe('削除と期限', () => {
  it('持ち主が消したファイルは、実体も一覧も消え、発言には削除済みと出る', async () => {
    const { a, app, path } = await room();
    const file = (await (await ownerUpload('gone.png')).json()) as FileRef;
    await hub.admin(apiOf(path), [
      ['to', app],
      ['body', 'look'],
      ['file', file.id],
    ]);
    await a.client.delivered();
    expect(await inBucket(file.id)).toBe(true);

    expect((await hub.admin(`/admin/api/files/${file.id}/delete`, {})).status).toBe(200);
    expect(await inBucket(file.id)).toBe(false);
    expect((await download(a.key, file.id)).status).toBe(404);
    expect(await filesAt()).not.toContain('gone.png');
    const live = await liveOf(path);
    // 名前は残り、削除済みと分かる（右のパネルの一覧からは消える）
    expect(live.messages.flatMap((m) => m.files)).toContainEqual(
      expect.objectContaining({ name: 'gone.png', deleted: true }),
    );
    expect(live.files).toEqual([]);
  });

  it('30 日たったファイルは取れず、添えられず、R2 からも消える', async () => {
    const { a, path } = await room();
    const b = await hub.machine('lib');
    const old = await upload(a.key, 'old.mp4');
    const recent = await upload(a.key, 'recent.mp4');
    await a.client.request('@cli', `${b.name}/lib`, 'see', null, [old.id]);
    await b.client.delivered();
    const day = 24 * 60 * 60 * 1000;
    const db = await storage();
    await db.exec('UPDATE files SET created_at = ? WHERE id = ?', Date.now() - (LIMITS.fileDays * day + 1000), old.id);
    await db.exec(
      'UPDATE files SET created_at = ? WHERE id = ?',
      Date.now() - (LIMITS.fileDays * day - 60_000),
      recent.id,
    );

    expect((await download(a.key, old.id)).status).toBe(404);
    expect((await download(a.key, recent.id)).status).toBe(200);
    expect(await a.client.rejected('@cli', `${b.name}/lib`, 'again', null, [old.id])).toBe('unknown_file');

    // 次の送信で、片付けの時刻を早い方に合わせ直す
    await upload(a.key, 'trigger.txt');
    await vi.waitFor(async () => expect(await inBucket(old.id)).toBe(false), { timeout: 10_000 });
    expect(await db.exec('SELECT id FROM files WHERE id = ?', old.id)).toHaveLength(0);
    expect(await inBucket(recent.id)).toBe(true);
    expect((await hub.admin(`${apiOf(path)}/live`)).status).toBe(200);
  });
});

describe('セッションの削除と添付', () => {
  it('そのセッションだけで使っていたファイルは消し、ほかでも使っているものは残す', async () => {
    const { app, path } = await room();
    const ws = path.slice(0, path.lastIndexOf('/'));
    const other = await movedTo(hub.admin(apiOf(ws), { title: 'other' }));
    const only = (await (await ownerUpload('only.txt')).json()) as FileRef;
    const shared = (await (await ownerUpload('shared.txt')).json()) as FileRef;
    for (const [at, ids] of [
      [path, [only.id, shared.id]],
      [other, [shared.id]],
    ] as const) {
      await hub.admin(apiOf(at), [['to', app], ['body', 'files'], ...ids.map((id): [string, string] => ['file', id])]);
    }

    await hub.admin(`${apiOf(path)}/delete`, {});
    expect((await hub.admin(`/admin/files/${only.id}`)).status).toBe(404);
    expect((await hub.admin(`/admin/files/${shared.id}`)).status).toBe(200);
  });
});
