// `sympathy access setup`：偽の Cloudflare の API と偽の pnpm（wrangler）で、作るアプリと設定する値を確かめる
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));
const TOKEN = 'cf-api-token-0123456789abcdef';

const FAKE_PNPM = `#!/bin/sh
echo "$*" >> "$FAKE_LOG"
case "$*" in
  *"whoami"*) printf '{"loggedIn":true,"accounts":[{"id":"acc1","name":"test"}]}' ;;
  *"secret bulk"*) cat > "$FAKE_LOG.secrets" ;;
esac
exit 0
`;

describe('sympathy access setup', () => {
  let dir: string;
  let log: string;
  let server: Server;
  let api: string;
  let apps: object[];
  let posted: { policies: { include: object[] }[]; domain: string }[];
  let forbidden: boolean;
  let providers: object[];

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sy-access-'));
    log = join(dir, 'calls');
    writeFileSync(join(dir, 'pnpm'), FAKE_PNPM);
    chmodSync(join(dir, 'pnpm'), 0o755);
    apps = [];
    posted = [];
    forbidden = false;
    providers = [{ type: 'onetimepin', config: {} }];
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (d) => {
        body += String(d);
      });
      req.on('end', () => {
        const send = (status: number, value: object) => res.writeHead(status).end(JSON.stringify(value));
        if (forbidden || req.headers.authorization !== `Bearer ${TOKEN}`) {
          send(403, { success: false, errors: [{ message: 'Authentication error' }] });
        } else if (req.url?.includes('/access/organizations')) {
          send(200, { success: true, result: { auth_domain: 'team.cloudflareaccess.com' } });
        } else if (req.url?.includes('/access/identity_providers')) {
          send(200, { success: true, result: providers });
        } else if (req.method === 'POST') {
          posted.push(JSON.parse(body));
          send(200, { success: true, result: { aud: 'new-aud' } });
        } else send(200, { success: true, result: apps });
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    api = typeof address === 'object' && address !== null ? `http://127.0.0.1:${address.port}` : '';
  });
  afterEach(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const setup = (args: string[] = ['--yes']): Promise<{ status: number | null; out: string }> =>
    new Promise((done) => {
      const child = spawn(
        process.execPath,
        [
          join(root, 'daemon/src/main.ts'),
          'access',
          'setup',
          '--email',
          'Admin@example.com',
          '--url',
          'https://hub.example.workers.dev',
          ...args,
        ],
        {
          cwd: root,
          env: {
            ...process.env,
            PATH: `${dir}:${process.env.PATH}`,
            SYMPATHY_HOME: join(dir, 'home'),
            FAKE_LOG: log,
            CLOUDFLARE_API_BASE_URL: api,
            CLOUDFLARE_ACCOUNT_ID: '',
          },
        },
      );
      let out = '';
      child.stdout.on('data', (d) => {
        out += String(d);
      });
      child.stderr.on('data', (d) => {
        out += String(d);
      });
      child.on('close', (status) => done({ status, out }));
      child.stdin.end(`${TOKEN}\n`);
    });
  const secrets = (): unknown =>
    existsSync(`${log}.secrets`) ? JSON.parse(readFileSync(`${log}.secrets`, 'utf8')) : null;

  it('/admin だけを守るアプリを作り、3 つの値をまとめて設定する。トークンは残さない', async () => {
    const done = await setup();
    expect(done.status, done.out).toBe(0);
    expect(posted).toHaveLength(1);
    expect(posted[0]?.domain).toBe('hub.example.workers.dev/admin');
    expect(posted[0]?.policies[0]?.include).toEqual([{ everyone: {} }]);
    expect(secrets()).toEqual({
      ACCESS_TEAM_DOMAIN: 'https://team.cloudflareaccess.com',
      ACCESS_USER_AUD: 'new-aud',
      ADMIN_EMAIL: 'admin@example.com',
    });
    expect(done.out).not.toContain(TOKEN);
    const home = join(dir, 'home');
    for (const file of existsSync(home) ? readdirSync(home) : []) {
      expect(readFileSync(join(home, file), 'utf8')).not.toContain(TOKEN);
    }
  });

  it('既にあるアプリは作り直さない。--only には管理者も入れる', async () => {
    const found = { domain: 'hub.example.workers.dev/admin', aud: 'old-aud', type: 'self_hosted' };
    apps = [{ ...found, policies: [{ decision: 'allow' }] }];
    // 既にあるポリシーは変えないので、絞る指定は断る
    expect((await setup(['--yes', '--only', 'guest@example.com'])).status).toBe(1);
    expect(secrets()).toBeNull();
    expect((await setup()).status).toBe(0);
    expect(posted).toHaveLength(0);
    expect(secrets()).toMatchObject({ ACCESS_USER_AUD: 'old-aud' });

    apps = [];
    expect((await setup(['--yes', '--only', 'guest@example.com'])).status).toBe(0);
    expect(posted[0]?.policies[0]?.include).toEqual([
      { email: { email: 'admin@example.com' } },
      { email: { email: 'guest@example.com' } },
    ]);
  });

  it('ログインで通れないアプリがあれば使わない。空の --only は、誰でも通すことにしない', async () => {
    for (const policies of [[], [{ decision: 'bypass' }], [{ decision: 'non_identity' }]]) {
      apps = [{ domain: 'hub.example.workers.dev/admin', aud: 'x', type: 'self_hosted', policies }];
      expect((await setup()).status).toBe(1);
    }
    apps = [];
    expect((await setup(['--yes', '--only', ''])).status).toBe(1);
    expect(posted).toHaveLength(0);
    expect(secrets()).toBeNull();
  });

  it('API に断られたとき・確認できないときは、何も変えない', async () => {
    const unconfirmed = await setup([]);
    expect(unconfirmed.status).toBe(1);
    forbidden = true;
    const refused = await setup();
    expect(refused.status).toBe(1);
    expect(refused.out).toContain('Authentication error');
    expect(posted).toHaveLength(0);
    expect(secrets()).toBeNull();
  });

  it('ログイン方法がアカウントのメンバーだけなら、One-time PIN の追加を案内する', async () => {
    providers = [{ type: 'cloudflare', config: { restrict_to_account_members: true } }];
    expect((await setup()).out).toContain('One-time PIN');

    providers = [...providers, { id: 'otp', type: 'onetimepin', config: {} }];
    expect((await setup()).out).not.toContain('One-time PIN');

    // 既にあるアプリが、メンバーのログインだけに絞っている
    apps = [
      {
        type: 'self_hosted',
        domain: 'hub.example.workers.dev/admin',
        aud: 'old-aud',
        allowed_idps: ['cf'],
        policies: [{ decision: 'allow' }],
      },
    ];
    expect((await setup()).out).toContain('One-time PIN');
  });
});
