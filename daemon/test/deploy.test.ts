// `sympathy deploy`：偽の pnpm（wrangler）で、更新しても管理トークンを上書きしないことと、途中で止まることを確かめる
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));

/** 呼ばれた引数を記録し、`FAKE_*` の指定どおりに応える */
const FAKE_PNPM = `#!/bin/sh
shift 0
echo "$*" >> "$FAKE_LOG"
case "$*" in
  *"wrangler login"*) touch "$FAKE_LOG.in" ;;
  *"whoami"*)
    if [ -n "$FAKE_LOGGED_OUT" ] && [ ! -f "$FAKE_LOG.in" ]; then exit 1; fi
    printf '{"loggedIn":true,"accounts":[{"id":"%s","name":"test"}]}' "\${FAKE_ACCOUNT:-acc1}" ;;
  *"r2 bucket info"*) exit "\${FAKE_NO_BUCKET:-0}" ;;
  *"wrangler deploy"*)
    [ -n "$FAKE_ABORTED" ] || echo '{"type":"deploy","version_id":"v1","targets":["https://hub.example"]}' > "$WRANGLER_OUTPUT_FILE_PATH"
    exit "\${FAKE_DEPLOY_FAILS:-0}" ;;
  *"secret list"*) printf '%s' "\${FAKE_SECRETS:-[]}"; exit "\${FAKE_LIST_FAILS:-0}" ;;
  *"secret put"*) cat > "$FAKE_LOG.token" ;;
esac
exit 0
`;

describe.skipIf(process.platform !== 'darwin')('sympathy deploy', () => {
  let dir: string;
  let log: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sy-deploy-'));
    log = join(dir, 'calls');
    writeFileSync(join(dir, 'pnpm'), FAKE_PNPM);
    chmodSync(join(dir, 'pnpm'), 0o755);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const deploy = (fake: Record<string, string> = {}, args = ['--yes']) =>
    spawnSync(process.execPath, [join(root, 'daemon/src/main.ts'), 'deploy', ...args], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        ...fake,
        PATH: `${dir}:${process.env.PATH}`,
        SYMPATHY_HOME: join(dir, 'home'),
        FAKE_LOG: log,
      },
    });
  const calls = (): string => (existsSync(log) ? readFileSync(log, 'utf8') : '');

  it('初回は置き場と管理トークンを作り、更新では上書きしない', () => {
    const first = deploy({ FAKE_NO_BUCKET: '1', FAKE_LOGGED_OUT: '1' });
    expect(first.status).toBe(0);
    expect(calls()).toContain('wrangler login');
    expect(calls()).toContain('r2 bucket create sympathy-files');
    // 端末でない出力には、トークンを書かない
    const token = readFileSync(`${log}.token`, 'utf8').trim();
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(first.stdout).not.toContain(token);
    expect(readFileSync(join(dir, 'home/admin-token'), 'utf8').trim()).toBe(token);

    rmSync(log);
    const update = deploy({ FAKE_SECRETS: '[{"name":"ADMIN_TOKEN","type":"secret_text"}]' });
    expect(update.status).toBe(0);
    expect(calls()).toContain('wrangler deploy');
    expect(calls()).not.toMatch(/secret put|bucket create|wrangler login/);
    expect(update.stdout).toMatch(/前回の配備：(?!なし)/);
  });

  it('前と違うアカウントには配備しない', () => {
    expect(deploy().status).toBe(0);
    rmSync(log);
    const other = deploy({ FAKE_ACCOUNT: 'acc2' });
    expect(other.status).toBe(1);
    expect(calls()).not.toContain('wrangler deploy');
  });

  it('確認できないとき・秘密の一覧が取れないとき・配備されなかったときは、先へ進まない', () => {
    const unconfirmed = deploy({}, []);
    expect(unconfirmed.status).toBe(1);
    expect(calls()).toBe('');

    expect(deploy({ FAKE_LIST_FAILS: '1' }).status).toBe(1);
    expect(deploy({ FAKE_SECRETS: 'oops' }).status).toBe(1);
    expect(calls()).not.toContain('secret put');

    // wrangler の確認で断ると、正常終了でも配備されていない
    const failures: Record<string, string>[] = [{ FAKE_DEPLOY_FAILS: '1' }, { FAKE_ABORTED: '1' }];
    for (const fake of failures) {
      rmSync(log);
      expect(deploy(fake).status).toBe(1);
      expect(calls()).not.toContain('secret');
    }
    expect(existsSync(join(dir, 'home/deploy.json'))).toBe(false);
  });
});
