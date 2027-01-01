// `sympathy service`：偽の launchctl（bootstrap は常駐を実際に起こし、bootout は止める）で確かめる
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MACHINE } from './fake-hub.ts';
import { makeWorld, type World } from './harness.ts';

const main = fileURLToPath(new URL('../src/main.ts', import.meta.url));

const FAKE_LAUNCHCTL = `#!/bin/sh
echo "$*" >> "$FAKE_LAUNCHD/calls"
stop() { [ -f "$FAKE_LAUNCHD/pid" ] && kill "$(cat "$FAKE_LAUNCHD/pid")" 2>/dev/null; rm -f "$FAKE_LAUNCHD/pid"; }
start() { "${process.execPath}" "${main}" daemon >/dev/null 2>&1 & echo $! > "$FAKE_LAUNCHD/pid"; }
case "$1" in
  print) [ -f "$FAKE_LAUNCHD/loaded" ] || exit 113; echo "  pid = $(cat "$FAKE_LAUNCHD/pid" 2>/dev/null || echo 1)" ;;
  bootstrap) touch "$FAKE_LAUNCHD/loaded"; start ;;
  bootout) rm -f "$FAKE_LAUNCHD/loaded"; stop ;;
  kickstart) stop; start ;;
esac
exit 0
`;

describe.skipIf(process.platform !== 'darwin')('sympathy service', () => {
  let fake: string;
  let world: World;

  beforeEach(async () => {
    fake = mkdtempSync('/tmp/sy-launchd-');
    writeFileSync(join(fake, 'launchctl'), FAKE_LAUNCHCTL, { mode: 0o755 });
    world = await makeWorld({ PATH: `${fake}:/usr/bin:/bin`, FAKE_LAUNCHD: fake });
  });
  afterEach(async () => {
    await world.cli(['service', 'uninstall', '--force']);
    await world.close();
    rmSync(fake, { recursive: true, force: true });
  });

  const calls = (): string => (existsSync(join(fake, 'calls')) ? readFileSync(join(fake, 'calls'), 'utf8') : '');
  /** harness の HOME は、SYMPATHY_HOME の隣 */
  const plist = (): string => join(world.state, '../h/Library/LaunchAgents/dev.sympathy.daemon.plist');

  it('登録して常駐を起こし、解除すると plist を消して止める', async () => {
    const installed = await world.cli(['service', 'install']);
    expect(installed.stderr).toBe('');
    expect(installed.code).toBe(0);
    expect(readFileSync(plist(), 'utf8')).toContain(`<string>${world.state}</string>`);
    expect((await world.cli(['status'])).code).toBe(0);

    const removed = await world.cli(['service', 'uninstall']);
    expect(removed.code).toBe(0);
    expect(existsSync(plist())).toBe(false);
    expect(calls()).toContain('bootout gui/');
  });

  it('前面で動いている常駐があるときは、登録しない', async () => {
    await world.daemon();
    const ran = await world.cli(['service', 'install']);
    expect(ran.code).toBe(1);
    expect(existsSync(plist())).toBe(false);
    // 登録はあるが読み込まれていないときの restart も、2 つ目を起こさない
    mkdirSync(join(plist(), '..'), { recursive: true });
    writeFileSync(plist(), (await world.cli(['service', 'plist'])).stdout);
    expect((await world.cli(['service', 'restart'])).code).toBe(1);
    expect(calls()).not.toContain('bootstrap');
  });

  it('処理中の依頼があるときは、--force がなければ起こし直さず、解除もしない', async () => {
    const printed = await world.cli(['service', 'plist']);
    mkdirSync(join(plist(), '..'), { recursive: true });
    writeFileSync(plist(), printed.stdout);
    writeFileSync(join(fake, 'loaded'), '');
    await world.project('api');
    await world.daemon();
    world.hub.deliver({ to: `${MACHINE}/api`, body: '@sleep 20000' });
    await world.hub.waitFor('start');

    for (const action of ['restart', 'uninstall']) {
      const ran = await world.cli(['service', action]);
      expect(ran.code).toBe(1);
      expect(ran.stderr).toContain('api');
    }
    expect(calls()).not.toMatch(/kickstart|bootout/);
    await world.stopDaemon();
    expect((await world.cli(['service', 'uninstall', '--force'])).code).toBe(0);
    expect(calls()).toContain('bootout');
  });
});
