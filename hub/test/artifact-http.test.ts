// アーティファクトの口：画面の追加と橋渡しの断り、端末の元の版（`base`）の確かめ、削除で表の記録まで消えること
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ARTIFACT_TOO_LARGE } from '../../shared/limit-text.ts';
import { LIMITS } from '../../shared/protocol.ts';
import { TestHub } from './support.ts';

let hub: TestHub;
beforeAll(async () => {
  hub = await TestHub.start();
});
afterAll(async () => {
  await hub.close();
});

/** 許可のある端末と、1 件公開したワークスペース */
async function published() {
  const device = await hub.machine('app');
  const workspace = ((await (await hub.admin('/admin/api/chat', { name: 'ws' })).json()) as { to: string }).to;
  const call = async (route: string, body?: object) => {
    const res = await fetch(`${hub.origin}/v1/artifacts${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${device.key}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const made = await call('', { workspace: workspace.split('/').at(-1), name: '表', html: '<p>1</p>' });
  return { call, workspace, id: String(made.body.id) };
}

describe('元の版', () => {
  it('数でない base は断り、上書きしない。省くか null なら足す', async () => {
    const { call, workspace, id } = await published();
    const write = (base: unknown) =>
      call('', { workspace: workspace.split('/').at(-1), id, html: '<p>next</p>', base });
    for (const base of ['1', 0, 1.5, false]) {
      const refused = await write(base);
      expect([base, refused.status, refused.body.error]).toEqual([base, 400, 'bad_frame']);
    }
    expect((await call(`/${id}`)).body).toMatchObject({ version: 1 });
    expect((await write(1)).body).toMatchObject({ version: 2 });
    expect((await write(null)).body).toMatchObject({ version: 3 });
    expect((await write(undefined)).body).toMatchObject({ version: 4 });
  });
});

describe('削除', () => {
  it('アーティファクトを消しても、ワークスペースを消しても、表の記録は残らない', async () => {
    const storage = await hub.server.getWorker().getDurableObjectStorage('HUB', { name: 'hub' });
    const rows = (artifact: string) => storage.exec('SELECT id FROM artifact_records WHERE artifact = ?', artifact);
    const add = JSON.stringify({ op: 'add', collection: 'items', data: { n: 1 } });

    const single = await published();
    const whole = await published();
    for (const { call, id } of [single, whole]) expect((await call(`/${id}/db`, { request: add })).status).toBe(200);
    expect(await rows(single.id)).toHaveLength(1);

    expect((await hub.admin(`/admin/api/artifacts/${single.id}/delete`, {})).status).toBe(200);
    expect(await rows(single.id)).toHaveLength(0);
    expect(await rows(whole.id)).toHaveLength(1);

    expect((await hub.admin(`/admin/api${whole.workspace.slice('/admin'.length)}/delete`, {})).status).toBe(200);
    expect(await rows(whole.id)).toHaveLength(0);
  });
});

describe('画面からの追加と、アプリの橋渡し', () => {
  const send = async (path: string, body: BodyInit) => {
    const res = await fetch(`${hub.origin}${path}`, {
      method: 'POST',
      headers: { Origin: hub.origin, Cookie: await hub.login() },
      body,
    });
    return [res.status, await res.json()];
  };

  it('ファイルを選ばない追加と、大きすぎる HTML は、理由を返して断る', async () => {
    expect(await send('/admin/api/artifacts', new FormData())).toEqual([
      400,
      { error: 'HTML ファイルを選んでください' },
    ]);
    const big = new FormData();
    big.set('file', new File(['x'.repeat(LIMITS.artifact + 20_000)], 'app.html'));
    expect(await send('/admin/api/artifacts', big)).toEqual([413, { error: ARTIFACT_TOO_LARGE }]);
  });

  it('状態の書き込みは、大きすぎる本文を受け取らない', async () => {
    const { id } = await published();
    const body = JSON.stringify({ key: 'k', value: 'v'.repeat(LIMITS.appRequest) });
    expect(await send(`/admin/artifacts/${id}/state`, body)).toEqual([413, { message: '要求が大きすぎます' }]);
  });
});
