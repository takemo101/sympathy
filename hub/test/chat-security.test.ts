// 会話の画面の保護：ログイン・Origin・CSP・HTML の扱いと、ほかのワークスペース
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, bodies, chatHelpers, next } from './chat-support.ts';
import { TestHub } from './support.ts';

let hub: TestHub;
beforeAll(async () => {
  hub = await TestHub.start();
});
afterAll(async () => {
  await hub.close();
});

const { workspace, session, room, say, open, live } = chatHelpers(() => hub);

describe('画面の保護', () => {
  it('ログインしないと見られず、何も作れず、送れない', async () => {
    const { b, app, lib, ws, path } = await room();
    await say(path, lib, 'confidential-body');
    await b.client.delivered();
    for (const page of ['/admin/chat', ws, path]) {
      const res = await hub.request(page);
      expect([page, res.status, res.headers.get('Location')]).toEqual([page, 303, '/admin/login']);
    }
    for (const value of [api('/admin/chat'), api(ws), api(path), `${api(path)}/live`]) {
      const res = await hub.request(value);
      expect([value, res.status]).toEqual([value, 401]);
      expect(await res.text()).not.toContain('confidential-body');
    }
    const posts: [string, Record<string, string>][] = [
      [api('/admin/chat'), { name: 'intruder-ws' }],
      [api(ws), { title: 'intruder-session' }],
      [`${api(ws)}/members`, { member: app }],
      [api(path), { to: lib, body: 'intruder-body' }],
    ];
    for (const [target, form] of posts) {
      expect([target, (await hub.request(target, { form })).status]).toEqual([target, 401]);
    }
    await b.client.peers();
    const view = await open(path);
    expect(JSON.stringify(view)).not.toContain('intruder');
    expect(view.current?.members).toHaveLength(2);
  });

  it('別の Origin からの POST を断る', async () => {
    const { b, app, lib, ws, path } = await room();
    const cookie = await hub.login();
    const posts: [string, Record<string, string>][] = [
      [api('/admin/chat'), { name: 'forged-ws' }],
      [api(ws), { title: 'forged-session' }],
      [`${api(ws)}/members`, { member: app }],
      [`${api(ws)}/rules`, { member: app, common: 'forged-rules' }],
      [`${api(path)}/talk`, { talk: 'on' }],
      [`${api(path)}/delete`, {}],
      [api(path), { to: lib, body: 'forged-body' }],
    ];
    for (const [target, form] of posts) {
      const res = await hub.request(target, { form, headers: { Cookie: cookie, Origin: 'https://evil.example' } });
      expect([target, res.status]).toEqual([target, 403]);
    }
    await b.client.peers();
    const view = await open(path);
    expect(JSON.stringify(view)).not.toContain('forged');
    expect(view.current?.members).toHaveLength(2);
    expect(view.current?.thread?.session.talk).toBe(false);
  });

  it('画面の CSP はインラインと eval のスクリプトを許さず、本文の枠はこのハブのものに限る', async () => {
    const { ws, path } = await room();
    for (const page of ['/admin/chat', ws, path]) {
      const res = await hub.admin(page);
      const csp = res.headers.get('Content-Security-Policy') ?? '';
      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain("script-src 'self';");
      expect(csp).not.toContain('unsafe-eval');
      expect(csp).toContain(`frame-src ${hub.origin}/admin/messages/`);
      const scripts = (await res.text()).match(/<script[^>]*>/g) ?? [];
      expect(scripts.length).toBeGreaterThan(0);
      for (const script of scripts) expect(script).toContain('src="/static/');
    }
  });

  it('画面のスクリプトは、静的ファイルとして配る', async () => {
    const res = await hub.request('/static/main.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('javascript');
  });

  it('本文・名前・題の HTML は、HTML として解釈されない値で返し、画面の HTML には混ぜない', async () => {
    const { b, lib } = await room();
    const ws = await workspace([lib], '<i>ws</i>');
    const { path } = await session(ws, '<i>title</i>');
    await say(path, lib, '<img src=x onerror=alert(1)>');
    await b.client.delivered();
    const res = await hub.admin(api(path));
    expect(res.headers.get('Content-Type')).toContain('application/json');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(bodies(await live(path))).toEqual(['<img src=x onerror=alert(1)>']);
    const page = await (await hub.admin(path)).text();
    expect(page).not.toContain('<img');
    expect(page).not.toContain('<i>');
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
    for (const value of [api('/admin/chat/nothing'), api(`${other}/${id}`), `${api(`${other}/${id}`)}/live`]) {
      expect([value, (await hub.admin(value)).status]).toEqual([value, 404]);
    }
    expect((await hub.admin(api(`${other}/${id}`), { to: lib, body: 'crossed' })).status).toBe(404);
    await b.client.peers();
  });
});
