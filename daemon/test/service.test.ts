// `sympathy service`：偽の launchctl（macOS）・systemctl（Linux）で確かめる。起こす指示は常駐を実際に起こし、止める指示は止める
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { systemd } from '../src/systemd.ts';
import { MACHINE } from './fake-hub.ts';
import { makeWorld, type World } from './harness.ts';

const main = fileURLToPath(new URL('../src/main.ts', import.meta.url));

/** 偽のコマンドの頭：呼ばれ方を記録し、常駐を起こす・止める */
const FAKE_SHELL = `#!/bin/sh
echo "$*" >> "$FAKE_SERVICE/calls"
stop() { [ -f "$FAKE_SERVICE/pid" ] && kill "$(cat "$FAKE_SERVICE/pid")" 2>/dev/null; rm -f "$FAKE_SERVICE/pid"; }
start() { "${process.execPath}" "${main}" daemon >/dev/null 2>&1 & echo $! > "$FAKE_SERVICE/pid"; }
`;

const LAUNCHD = {
  fakes: {
    launchctl: `${FAKE_SHELL}case "$1" in
  print) [ -f "$FAKE_SERVICE/loaded" ] || exit 113; echo "  pid = $(cat "$FAKE_SERVICE/pid" 2>/dev/null || echo 1)" ;;
  bootstrap) touch "$FAKE_SERVICE/loaded"; start ;;
  bootout) rm -f "$FAKE_SERVICE/loaded"; stop ;;
  kickstart) stop; start ;;
esac
exit 0
`,
  },
  /** harness の HOME（SYMPATHY_HOME の隣）から */
  file: 'Library/LaunchAgents/dev.sympathy.daemon.plist',
  writtenHome: (state: string): string => `<string>${state}</string>`,
  started: /^bootstrap /m,
  stopped: /^bootout gui\//m,
  restartedOrStopped: /kickstart|bootout/,
};

const SYSTEMD = {
  fakes: {
    systemctl: `${FAKE_SHELL}if [ -f "$FAKE_SERVICE/nobus" ]; then
  echo "Failed to connect to bus: No medium found" >&2
  exit 1
fi
case "$2" in
  show)
    if [ -f "$FAKE_SERVICE/loaded" ]; then
      printf 'MainPID=%s\\nActiveState=active\\nUnitFileState=enabled\\n' "$(cat "$FAKE_SERVICE/pid" 2>/dev/null || echo 1)"
    else
      printf 'MainPID=0\\nActiveState=inactive\\nUnitFileState=\\n'
    fi ;;
  enable) touch "$FAKE_SERVICE/loaded"; start ;;
  disable) rm -f "$FAKE_SERVICE/loaded"; stop ;;
  restart) stop; start ;;
esac
exit 0
`,
    loginctl: `#!/bin/sh
echo "loginctl $*" >> "$FAKE_SERVICE/calls"
if [ -f "$FAKE_SERVICE/linger" ]; then echo Linger=yes; else echo Linger=no; fi
`,
  },
  file: '.config/systemd/user/sympathy.service',
  writtenHome: (state: string): string => `Environment="SYMPATHY_HOME=${state}"`,
  started: /^--user enable --now sympathy\.service$/m,
  stopped: /^--user disable --now sympathy\.service$/m,
  restartedOrStopped: /--user (restart|disable|stop)/,
};

const platform = process.platform === 'darwin' ? LAUNCHD : SYSTEMD;

describe.skipIf(process.platform !== 'darwin' && process.platform !== 'linux')('sympathy service', () => {
  let fake: string;
  let world: World;

  beforeEach(async () => {
    fake = mkdtempSync('/tmp/sy-service-');
    for (const [name, script] of Object.entries(platform.fakes))
      writeFileSync(join(fake, name), script, { mode: 0o755 });
    world = await makeWorld({ PATH: `${fake}:/usr/bin:/bin`, FAKE_SERVICE: fake });
  });
  afterEach(async () => {
    rmSync(join(fake, 'nobus'), { force: true });
    await world.cli(['service', 'uninstall', '--force']);
    await world.close();
    rmSync(fake, { recursive: true, force: true });
  });

  const calls = (): string => (existsSync(join(fake, 'calls')) ? readFileSync(join(fake, 'calls'), 'utf8') : '');
  /** harness の HOME は、SYMPATHY_HOME の隣 */
  const registered = (): string => join(world.state, '../h', platform.file);
  const register = async (): Promise<void> => {
    const printed = await world.cli(['service', 'plist']);
    mkdirSync(join(registered(), '..'), { recursive: true });
    writeFileSync(registered(), printed.stdout);
  };

  it('登録して常駐を起こし、解除すると登録を消して止める', async () => {
    const installed = await world.cli(['service', 'install']);
    expect(installed.stderr).toBe('');
    expect(installed.code).toBe(0);
    expect(readFileSync(registered(), 'utf8')).toContain(platform.writtenHome(world.state));
    expect(calls()).toMatch(platform.started);
    expect((await world.cli(['status'])).code).toBe(0);

    const removed = await world.cli(['service', 'uninstall']);
    expect(removed.code).toBe(0);
    expect(existsSync(registered())).toBe(false);
    expect(calls()).toMatch(platform.stopped);
  });

  it('前面で動いている常駐があるときは、登録しない', async () => {
    await world.daemon();
    const ran = await world.cli(['service', 'install']);
    expect(ran.code).toBe(1);
    expect(existsSync(registered())).toBe(false);
    // 登録はあるが読み込まれていないときの restart も、2 つ目を起こさない
    await register();
    expect((await world.cli(['service', 'restart'])).code).toBe(1);
    expect(calls()).not.toMatch(platform.started);
  });

  it('処理中の依頼があるときは、--force がなければ起こし直さず、解除もしない', async () => {
    await register();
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
    expect(calls()).not.toMatch(platform.restartedOrStopped);
    await world.stopDaemon();
    expect((await world.cli(['service', 'uninstall', '--force'])).code).toBe(0);
    expect(calls()).toMatch(platform.stopped);
  });

  it.runIf(process.platform === 'linux')(
    'linger が無効なら、有効にする方法を install と doctor が出し、自分では有効にしない',
    async () => {
      const installed = await world.cli(['service', 'install']);
      expect(installed.code).toBe(0);
      expect(installed.stdout).toContain('loginctl enable-linger');
      expect((await world.cli(['doctor'])).stdout).toContain('loginctl enable-linger');
      expect(calls()).not.toMatch(/^loginctl enable-linger/m);

      writeFileSync(join(fake, 'linger'), '');
      expect((await world.cli(['service', 'install'])).stdout).not.toContain('enable-linger');
      expect((await world.cli(['doctor'])).stdout).not.toContain('enable-linger');
    },
  );

  it.runIf(process.platform === 'linux')('利用者の systemd に届かなければ、理由を出して、何も書かない', async () => {
    writeFileSync(join(fake, 'nobus'), '');
    const ran = await world.cli(['service', 'install']);
    expect(ran.code).toBe(1);
    expect(ran.stderr).toContain('XDG_RUNTIME_DIR');
    expect(existsSync(registered())).toBe(false);
  });
});

describe('systemd の unit', () => {
  let home: string;

  beforeEach(() => {
    home = mkdtempSync('/tmp/sy-unit-');
    vi.stubEnv('HOME', home);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });

  it('空白・%・$・引用符・バックスラッシュを含む値を、systemd の書き方にして、そのまま読み戻せる', () => {
    const state = `${home}/a b/100%/$x/"q"\\n`;
    const path = '/opt/my tools/bin:/x%h/$HOME';
    vi.stubEnv('SYMPATHY_HOME', state);
    vi.stubEnv('PATH', path);
    systemd.write();
    const text = readFileSync(systemd.path(), 'utf8');
    expect(text).toContain(`Environment="SYMPATHY_HOME=${home}/a b/100%%/$x/\\"q\\"\\\\n"\n`);
    expect(text).toContain(`Environment="PATH=/opt/my tools/bin:/x%%h/$HOME"\n`);
    // `append:` は引用符を読まないので、指定子だけを逃がす
    expect(text).toContain(`StandardOutput=append:${home}/a b/100%%/$x/"q"\\n/daemon.log\n`);
    // `$` を置き換えさせない
    expect(text).toMatch(/^ExecStart=:"/m);
    expect(systemd.registration()).toEqual({ program: process.execPath, home: state, searchPath: path });
  });
});
