// 会話の画面の保護：ログイン・Origin・CSP・HTML の扱いと、ほかのワークスペース
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chatHelpers, next } from './chat-support.ts';
import { TestHub } from './support.ts';

let hub: TestHub;
beforeAll(async () => {
  hub = await TestHub.start();
});
afterAll(async () => {
  await hub.close();
});

const { workspace, session, room, say, live } = chatHelpers(() => hub);

describe('画面の保護', () => {
  it('ログインしないと見られず、何も作れず、送れない', async () => {
    const { b, app, lib, ws, path } = await room();
    await say(path, lib, 'confidential-body');
    await b.client.delivered();
    for (const page of ['/admin/chat', ws, path, `${path}/live`]) {
      const res = await hub.request(page);
      expect([page, res.status, res.headers.get('Location')]).toEqual([page, 303, '/admin/login']);
      expect(await res.text()).not.toContain('confidential-body');
    }
    await hub.request('/admin/chat', { form: { name: 'intruder-ws' } });
    await hub.request(ws, { form: { title: 'intruder-session' } });
    await hub.request(`${ws}/members`, { form: { member: app } });
    await hub.request(path, { form: { to: lib, body: 'intruder-body' } });
    await b.client.peers();
    const page = await (await hub.admin(path)).text();
    expect(page).not.toContain('intruder');
    expect(page).toContain('参加者<span class="count">2</span>');
  });

  it('別の Origin からの POST を断る', async () => {
    const { b, app, lib, ws, path } = await room();
    const cookie = await hub.login();
    const posts: [string, Record<string, string>][] = [
      ['/admin/chat', { name: 'forged-ws' }],
      [ws, { title: 'forged-session' }],
      [`${ws}/members`, { member: app }],
      [path, { to: lib, body: 'forged-body' }],
    ];
    for (const [target, form] of posts) {
      const res = await hub.request(target, { form, headers: { Cookie: cookie, Origin: 'https://evil.example' } });
      expect([target, res.status]).toEqual([target, 403]);
    }
    await b.client.peers();
    const page = await (await hub.admin(path)).text();
    expect(page).not.toContain('forged');
    expect(page).toContain('参加者<span class="count">2</span>');
  });

  it('画面の CSP はインラインと eval のスクリプトを許さず、本文を描くスクリプトは会話の画面だけに読ませる', async () => {
    const { ws, path } = await room();
    const res = await hub.admin(path);
    const csp = res.headers.get('Content-Security-Policy') ?? '';
    expect(csp).toContain("script-src 'self';");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain(`frame-src ${hub.origin}/admin/messages/`);
    expect(await res.text()).toContain('<script type="module" src="/static/chat.js">');
    for (const page of ['/admin/chat', ws, `${path}/live`, '/admin']) {
      const other = await hub.admin(page);
      expect(other.headers.get('Content-Security-Policy')).not.toContain("script-src 'unsafe");
      expect(await other.text()).not.toContain('/static/chat.js');
    }
  });

  it('描画のスクリプトは、静的ファイルとして配る', async () => {
    const res = await hub.request('/static/chat.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('javascript');
  });

  it('本文・名前・題の HTML は文字として表示する', async () => {
    const { b, lib } = await room();
    const ws = await workspace([lib], '<i>ws</i>');
    const { path } = await session(ws, '<i>title</i>');
    await say(path, lib, '<img src=x onerror=alert(1)>');
    await b.client.delivered();
    const html = `${await (await hub.admin(path)).text()}${await live(path)}`;
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<i>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('HTML の枠は、ログインした人にだけ、隔離する CSP を付けて配る', async () => {
    const { b, lib, path } = await room();
    await say(path, lib, 'see:\n\n```html\n<p>first</p>\n```\n\n> ```HTML\n> <p>second</p>\n> ```\n\n```js\nx()\n```');
    const { message } = await next(b.client);
    const frame = `/admin/messages/${message.id}/frame`;
    const res = await hub.admin(`${frame}/1`);
    expect(await res.text()).toMatch(/<p>second<\/p>$/);
    const csp = res.headers.get('Content-Security-Policy') ?? '';
    for (const part of ['sandbox allow-scripts;', "default-src 'none'", "connect-src 'none'", "form-action 'none'"]) {
      expect(csp).toContain(part);
    }
    expect(csp).not.toContain('allow-same-origin');
    expect(res.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');

    const anonymous = await hub.request(`${frame}/0`);
    expect([anonymous.status, anonymous.headers.get('Location')]).toEqual([303, '/admin/login']);
    for (const n of ['2', '-1', 'x']) expect((await hub.admin(`${frame}/${n}`)).status).toBe(404);
  });

  it('ないワークスペースや、別のワークスペースのセッションは 404 で、送れない', async () => {
    const { b, lib, id } = await room();
    const other = await workspace([lib], 'other');
    for (const page of ['/admin/chat/nothing', `${other}/${id}`, `${other}/${id}/live`]) {
      expect([page, (await hub.admin(page)).status]).toEqual([page, 404]);
    }
    expect((await hub.admin(`${other}/${id}`, { to: lib, body: 'crossed' })).status).toBe(404);
    await b.client.peers();
  });
});
