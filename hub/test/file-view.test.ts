// ファイルのビューア（F35）：種類の選び方、CSV の読み取り、権限、非信頼の中身の出し方
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CELLS_MAX, parseTable } from '../src/csv.ts';
import { opensViewer, VIEW_LIMIT, viewKind } from '../src/view-kind.ts';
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

const as = (email: string) => (path: string, form?: Record<string, string>) =>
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

async function upload(name: string, body: string | Uint8Array<ArrayBuffer>): Promise<string> {
  const res = await fetch(`${hub.origin}/admin/files?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'Cf-Access-Jwt-Assertion': access.token({ aud: [AUDIENCE], email: OWNER }), Origin: hub.origin },
    body,
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

const page = async (id: string) => (await admin(`/admin/files/${id}/view`)).text();
const HOSTILE = '<script>alert(1)</script><img src=x onerror=alert(2)>';

describe('種類の選び方', () => {
  it('拡張子で決め、大きすぎる文字のファイルと知らない種類は保存のままにする', () => {
    const kinds = ['a.PNG', 'a.mp4', 'a.mp3', 'a.svg', 'a.md', 'a.log', 'a.ts', 'a.tsv', 'a.htm', 'a.pdf'].map(
      (name) => viewKind(name)?.kind,
    );
    expect(kinds).toEqual(['image', 'video', 'audio', 'svg', 'markdown', 'text', 'text', 'table', 'html', 'pdf']);
    expect([viewKind('a.zip'), viewKind('md')]).toEqual([null, null]);
    expect(opensViewer({ name: 'a.txt', size: VIEW_LIMIT })).toBe(true);
    expect(opensViewer({ name: 'a.txt', size: VIEW_LIMIT + 1 })).toBe(false);
    expect(opensViewer({ name: 'a.mp4', size: VIEW_LIMIT + 1 })).toBe(true);
  });
});

describe('CSV の読み取り', () => {
  it('引用の中の区切り・改行・二重の引用符と、空の値', () => {
    expect(parseTable('a,"b,c","d ""e""\r\nf"\r\ng,,\n', ',').rows).toEqual([
      ['a', 'b,c', 'd "e"\r\nf'],
      ['g', '', ''],
    ]);
  });

  it('末尾の改行は行を増やさず、途中の引用符はただの文字、閉じていない引用は最後まで読む', () => {
    expect(parseTable('', ',').rows).toEqual([]);
    expect(parseTable('a\n\nb\r', ',').rows).toEqual([['a'], [''], ['b']]);
    expect(parseTable('5" pipe\tx,y\n"open\tz', '\t').rows).toEqual([['5" pipe', 'x,y'], ['open\tz']]);
    expect(parseTable('a,', ',').rows).toEqual([['a', '']]);
    expect(parseTable('""', ',').rows).toEqual([['']]);
  });
});

describe('表の大きさ', () => {
  it('値が多すぎる表は、途中で止めて知らせる', () => {
    const many = parseTable('a,\n'.repeat(CELLS_MAX), ',');
    expect(many.truncated).toBe(true);
    expect(many.rows.flat()).toHaveLength(CELLS_MAX);
    expect(parseTable(','.repeat(CELLS_MAX + 5), ',').rows[0]).toHaveLength(CELLS_MAX);
  });
});

describe('画面', () => {
  it('文字・Markdown・CSV の中身は、エスケープして出す', async () => {
    for (const name of ['x.txt', 'x.md', 'x.csv']) {
      const html = await page(await upload(name, HOSTILE));
      expect([name, html.includes('<script>alert'), html.includes('<img src=x')]).toEqual([name, false, false]);
      expect(html).toContain('&lt;script&gt;alert(1)');
    }
  });

  it('HTML は、隔離した枠の経路でだけ中身を配る', async () => {
    const id = await upload('x.html', HOSTILE);
    const res = await admin(`/admin/files/${id}/view`);
    const shown = await res.text();
    expect(shown).not.toContain('alert(1)');
    expect(shown).toContain(`<iframe sandbox="allow-scripts" src="/admin/files/${id}/frame"`);
    expect(res.headers.get('Content-Security-Policy')).not.toContain('unsafe');
    const frame = await admin(`/admin/files/${id}/frame`);
    expect(frame.headers.get('Content-Security-Policy')).toMatch(/^sandbox allow-scripts; default-src 'none';/);
    expect(await frame.text()).toBe(HOSTILE);
    // 直に開くと外へ移れるので、画面へ戻す
    const direct = await fetch(`${hub.origin}/admin/files/${id}/frame`, {
      headers: {
        'Cf-Access-Jwt-Assertion': access.token({ aud: [AUDIENCE], email: OWNER }),
        'Sec-Fetch-Dest': 'document',
      },
      redirect: 'manual',
    });
    expect([direct.status, direct.headers.get('Location')]).toEqual([303, `/admin/files/${id}/view`]);
    // 保存の経路は添付のまま。枠の経路は HTML だけ
    expect((await admin(`/admin/files/${id}`)).headers.get('Content-Disposition')).toMatch(/^attachment;/);
    expect((await admin(`/admin/files/${await upload('y.txt', HOSTILE)}/frame`)).status).toBe(404);
  });

  it('モーダル用の表示だけを、同じ画面の中の枠に入れられる', async () => {
    const id = await upload('e.md', HOSTILE);
    const page = await admin(`/admin/files/${id}/view`);
    const embed = await admin(`/admin/files/${id}/view?embed=1`);
    expect(page.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    expect(embed.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'self'");
    expect(embed.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
    const html = await embed.text();
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('class="side"');
  });

  it('UTF-8 でない文字は置き換えて知らせ、上限を超える文字のファイルは出さない', async () => {
    const broken = await page(await upload('sjis.txt', new Uint8Array([0x61, 0x82, 0xa0, 0x62])));
    expect(broken).toContain('UTF-8 として読めない箇所');
    const big = await page(await upload('big.txt', 'z'.repeat(VIEW_LIMIT + 1)));
    expect(big).not.toContain('zzzz');
    expect(big).toContain('ダウンロードしてください');
  });

  it('PDF を画面で開くと、間にページを挟まず、PDF の表示へ移す', async () => {
    const id = await upload('p.pdf', '%PDF-1.4');
    const res = await admin(`/admin/files/${id}/view`);
    expect([res.status, res.headers.get('Location')]).toEqual([303, `/admin/files/${id}/pdf`]);
    expect((await admin(`/admin/files/${id}/view?embed=1`)).status).toBe(200);
  });

  it('PDF は、PDF の表示の経路でだけ inline にする', async () => {
    const id = await upload('x.pdf', '%PDF-1.4');
    const res = await admin(`/admin/files/${id}/pdf`);
    expect(res.headers.get('Content-Disposition')).toMatch(/^inline;/);
    expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'none'; frame-ancestors 'self'");
    expect((await admin(`/admin/files/${id}`)).headers.get('Content-Security-Policy')).toContain('sandbox');
    expect((await admin(`/admin/files/${await upload('z.html', 'x')}/pdf`)).status).toBe(404);
  });

  it('参加していないワークスペースのファイルは、招待した人には画面も枠も PDF も 404', async () => {
    const workspace = async (name: string) => (await admin('/admin/chat', { name })).headers.get('Location') ?? '';
    const joined = await workspace('joined');
    const closed = await workspace('closed');
    const idOf = (path: string) => path.split('/').at(-1) ?? '';
    const guest = as(GUEST);
    const invited = await (await admin('/admin/people/invite', { workspace: idOf(joined) })).text();
    await guest(/\/admin\/invite\/[A-Za-z0-9_-]+/.exec(invited)?.[0] ?? '', { name: 'guest' });
    const waiting = await (await admin('/admin/people')).text();
    await admin('/admin/people/approve', { invite: /name="invite" value="([0-9a-f]+)"/.exec(waiting)?.[1] ?? '' });

    const share = async (at: string, name: string) => {
      const file = await upload(name, HOSTILE);
      expect((await admin(`/admin/shared?workspace=${idOf(at)}`, { name, file, base: '' })).status).toBe(303);
      return file;
    };
    const mine = await share(joined, 'mine.html');
    for (const route of ['view', 'frame']) expect((await guest(`/admin/files/${mine}/${route}`)).status).toBe(200);
    for (const [name, routes] of [
      ['theirs.html', ['view', 'frame']],
      ['theirs.pdf', ['view', 'pdf']],
    ] as const) {
      const theirs = await share(closed, name);
      for (const route of routes) {
        const res = await guest(`/admin/files/${theirs}/${route}`);
        expect([name, route, res.status]).toEqual([name, route, 404]);
        expect(await res.text()).not.toContain('alert(1)');
      }
    }
  });
});
