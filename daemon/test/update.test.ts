// `sympathy update`：偽の curl で、Release の取得から install.sh による差し替えまでを確かめる
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { update } from '../src/cli-update.ts';

const installer = fileURLToPath(new URL('../../install.sh', import.meta.url));

/** この端末向けの配布物。配っていない端末では undefined */
const TARGET = (
  {
    'darwin-arm64': 'aarch64-apple-darwin',
    'linux-x64': 'x86_64-unknown-linux-gnu',
    'linux-arm64': 'aarch64-unknown-linux-gnu',
  } as Record<string, string>
)[`${process.platform}-${process.arch}`];
const ASSET = `sympathy-${TARGET}.tar.gz`;

/** 最新の版は `FAKE_TAG`。配布物は `$FAKE_DIR/release` に置いたもの */
const FAKE_CURL = `#!/bin/sh
out=""; url=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift ;;
    --max-time) shift ;;
    -*) ;;
    *) url="$1" ;;
  esac
  shift
done
echo "$url" >> "$FAKE_DIR/calls"
case "$url" in
  */releases/latest) printf '{"tag_name":"%s"}' "$FAKE_TAG" ;;
  */install.sh) cat "$FAKE_INSTALLER" ;;
  */download/*) cp "$FAKE_DIR/release/\${url##*/}" "$out" ;;
  *) exit 22 ;;
esac
`;

describe.skipIf(TARGET === undefined)('sympathy update', () => {
  let dir: string;
  let program: string;
  const output: string[] = [];

  beforeEach(() => {
    dir = mkdtempSync('/tmp/sy-update-');
    const release = join(dir, 'release');
    for (const folder of [release, join(dir, 'bin'), join(dir, 'installed'), join(dir, 'home')]) mkdirSync(folder);
    program = join(dir, 'installed/sympathy');
    writeFileSync(program, 'old');
    writeFileSync(join(dir, 'bin/curl'), FAKE_CURL, { mode: 0o755 });
    // 自動起動は未登録。利用者の launchd・systemd には触れない
    for (const name of ['launchctl', 'systemctl'])
      writeFileSync(join(dir, 'bin', name), '#!/bin/sh\nexit 113\n', { mode: 0o755 });
    writeFileSync(join(release, 'sympathy'), '#!/bin/sh\necho "sympathy 9.9.9"\n');
    chmodSync(join(release, 'sympathy'), 0o755);
    const packed = spawnSync('/bin/sh', [
      '-c',
      `cd "${release}" && tar -czf ${ASSET} sympathy && shasum -a 256 ${ASSET} > checksums.txt`,
    ]);
    expect(packed.status).toBe(0);
    vi.stubEnv('PATH', `${join(dir, 'bin')}:/usr/bin:/bin`);
    vi.stubEnv('HOME', join(dir, 'home'));
    vi.stubEnv('SYMPATHY_HOME', join(dir, 'home/s'));
    vi.stubEnv('FAKE_DIR', dir);
    vi.stubEnv('FAKE_INSTALLER', installer);
    vi.stubEnv('FAKE_TAG', 'v9.9.9');
    // update が子に渡すために書き換える環境変数は、終わったら戻す
    for (const name of ['INSTALL_DIR', 'VERSION', 'SYMPATHY_UPDATING']) vi.stubEnv(name, undefined);
    output.length = 0;
    vi.spyOn(console, 'log').mockImplementation((line: string) => void output.push(line));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  const calls = (): string => (existsSync(join(dir, 'calls')) ? readFileSync(join(dir, 'calls'), 'utf8') : '');

  it('--check は、取得も入れ替えもしない', async () => {
    await update(['--check'], [program]);
    expect(output.join('\n')).toContain('9.9.9');
    expect(calls()).not.toContain('install.sh');
    expect(readFileSync(program, 'utf8')).toBe('old');
  });

  it('新しい版に入れ替える。同じか古い版なら、何もしない', async () => {
    await update([], [program]);
    expect(readFileSync(program, 'utf8')).toContain('9.9.9');
    expect(calls()).toContain('/releases/download/v9.9.9/');

    rmSync(join(dir, 'calls'));
    vi.stubEnv('FAKE_TAG', 'v0.0.1');
    await update([], [program]);
    expect(calls()).not.toContain('install.sh');
  });

  it('install.sh は、UTF-8 のロケールでも最後まで出す', () => {
    const ran = spawnSync('/bin/sh', [installer], {
      encoding: 'utf8',
      env: { ...process.env, LC_ALL: 'en_US.UTF-8', INSTALL_DIR: join(dir, 'installed') },
    });
    expect(ran.stderr).not.toContain('unbound variable');
    expect(ran.stdout).toContain('sympathy 9.9.9');
  });

  it('チェックサムが合わなければ、前の版のまま失敗する', async () => {
    writeFileSync(join(dir, 'release/checksums.txt'), `${'0'.repeat(64)}  ${ASSET}\n`);
    await expect(update([], [program])).rejects.toThrow();
    expect(readFileSync(program, 'utf8')).toBe('old');
  });

  it('ソースから動かしているものは、入れ替えない', async () => {
    await expect(update([], [process.execPath, 'main.ts'])).rejects.toThrow();
    expect(calls()).toBe('');
  });
});
