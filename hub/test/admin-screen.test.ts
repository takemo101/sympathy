import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LIMITS } from '../../shared/protocol.ts';
import { TestHub } from './support.ts';

let hub: TestHub;
beforeAll(async () => {
  hub = await TestHub.start();
});
afterAll(async () => {
  await hub.close();
});

/** 画面から HTML を上げて作った、アーティファクトの ID と置き場所 */
async function published() {
  const workspace = /\/admin\/chat\/(.+)$/.exec(
    (await hub.admin('/admin/chat', { name: 'ws' })).headers.get('Location') ?? '',
  )?.[1] as string;
  const body = new FormData();
  body.set('workspace', workspace);
  body.set('name', 'app');
  body.set('file', new File(['<p>x</p>'], 'app.html', { type: 'text/html' }));
  const cookie = await hub.login();
  const res = await fetch(`${hub.origin}/admin/artifacts`, {
    method: 'POST',
    redirect: 'manual',
    headers: { Origin: hub.origin, Cookie: cookie },
    body,
  });
  const id = res.headers.get('Location')?.split('/').at(-1) as string;
  return { workspace, id, cookie };
}

describe('アーティファクトの画面', () => {
  it('一覧は、行を押して開くためのスクリプトを読み込む', async () => {
    const { workspace } = await published();
    const page = await (await hub.admin(`/admin/artifacts?workspace=${workspace}`)).text();
    expect(page).toContain('<tr data-href="/admin/artifacts/');
    expect(page).toContain('src="/static/ui.js"');
  });

  it('モーダル用の表示は、アプリだけを出し、同じ画面の中の枠にだけ入れられる', async () => {
    const { id, cookie } = await published();
    const res = await fetch(`${hub.origin}/admin/artifacts/${id}?embed=1`, { headers: { Cookie: cookie } });
    expect(res.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'self'");
    const html = await res.text();
    expect(html).toContain(`data-frame="/admin/artifacts/${id}/frame?v=1"`);
    // 管理の操作は、ページにだけ置く（送った後の移動が、枠の中に入らない）
    expect(html).not.toContain(`action="/admin/artifacts/${id}/delete"`);
    expect(html).not.toContain(`action="/admin/artifacts/${id}/network"`);
    expect(html).not.toContain('class="side"');
  });

  it('モーダル用の表示を直に開くと、いつものページへ移す', async () => {
    const { id, cookie } = await published();
    const res = await fetch(`${hub.origin}/admin/artifacts/${id}?embed=1`, {
      redirect: 'manual',
      headers: { Cookie: cookie, 'Sec-Fetch-Dest': 'document' },
    });
    expect([res.status, res.headers.get('Location')]).toEqual([303, `/admin/artifacts/${id}`]);
  });

  it('状態の書き込みは、大きすぎる本文を受け取らない', async () => {
    const { id, cookie } = await published();
    const res = await fetch(`${hub.origin}/admin/artifacts/${id}/state`, {
      method: 'POST',
      headers: { Origin: hub.origin, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'k', value: 'v'.repeat(LIMITS.appRequest) }),
    });
    expect([res.status, await res.json()]).toEqual([413, { message: '要求が大きすぎます' }]);
  });
});
