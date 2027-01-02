// `sympathy update`：最新の Release に入れ替え、自動起動の常駐を起こし直す（F34）。
// 取得・検査・差し替えは `install.sh` が持つ（入れ方を 2 か所にしない）。

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { autostart } from './autostart.ts';
import { only, parseArgs } from './cli-args.ts';
import { daemonState, waitDaemon } from './daemon-control.ts';
import { ensureHome, selfCommand, VERSION } from './files.ts';
import { parseJson, textField } from './json.ts';
import { capture, run } from './process.ts';

const REPO = 'takemo101/sympathy';
const LATEST = `https://api.github.com/repos/${REPO}/releases/latest`;
const INSTALLER = `https://raw.githubusercontent.com/${REPO}/main/install.sh`;
const TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

async function fetched(url: string): Promise<string> {
  const ran = await capture(homedir(), 'curl', ['-fsSL', '--max-time', '30', url]);
  if (ran.code !== 0) throw new Error(`取得できません：${url}\n${ran.err.trim()}`);
  return ran.out;
}

const numbers = (version: string): number[] => version.split('.').map(Number);

/** `a` が `b` より新しい */
function newer(a: string, b: string): boolean {
  const x = numbers(a);
  const y = numbers(b);
  for (let i = 0; i < 3; i += 1) {
    const difference = (x[i] ?? 0) - (y[i] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

/** 起こし直すと処理中の依頼は失敗になるので、暇なときだけ自動で起こし直す */
async function restartDaemon(noRestart: boolean, program: string): Promise<void> {
  const found = autostart.registration();
  if (found !== null && (await autostart.loaded()) !== null) {
    if (found.program !== program)
      console.log(
        `自動起動は別の場所の sympathy を起こします（${found.program}）。sympathy service install で登録し直してください`,
      );
    const busy = (await daemonState(found.home))?.busy ?? [];
    if (busy.length > 0)
      console.log(
        `処理中の依頼があるので（${busy.join('、')}）、常駐は起こし直していません。終わったら sympathy service restart`,
      );
    else if (noRestart) console.log('常駐を起こし直してください：sympathy service restart');
    else {
      await autostart.restart();
      if (!(await waitDaemon(found.home))) throw new Error(`常駐が応えません。${found.home}/daemon.log を見てください`);
      console.log('常駐を起こし直しました');
    }
  } else if ((await daemonState(ensureHome())) !== null)
    console.log(
      '常駐が、自動起動でなく動いています。止めて起こし直してください（自動起動にするなら sympathy service install）',
    );
  else console.log('常駐は動いていません。sympathy service install で、ログイン時に起こせます');
}

/** `command` は、いま動いている sympathy の起こし方 */
export async function update(args: readonly string[], command: readonly string[] = selfCommand()): Promise<void> {
  const options = parseArgs(args, ['--version'], ['--check', '--no-restart']);
  only(options, 0);
  const program = command[0] ?? '';
  // ソースから動かしているものは、入れ替えるバイナリがない
  if (command.length !== 1 || basename(program) !== 'sympathy')
    throw new Error('入れたバイナリではありません。ソースを更新して just install してください');
  const wanted = options.values.get('--version');
  const tag = wanted ?? textField(parseJson(await fetched(LATEST)), 'tag_name');
  if (!TAG.test(tag))
    throw new Error(wanted === undefined ? '最新の版が分かりません' : '--version は v0.1.2 の形にしてください');
  const version = tag.slice(1);
  const needed = wanted === undefined ? newer(version, VERSION) : version !== VERSION;
  if (options.values.has('--check')) {
    console.log(needed ? `新しい版があります：${VERSION} → ${version}` : `最新です（${VERSION}）`);
    return;
  }
  const noRestart = options.values.has('--no-restart');
  if (!needed) {
    console.log(`最新です（${VERSION}）`);
    // 前の更新で起こし直せていない常駐
    const running = await daemonState(autostart.registration()?.home ?? ensureHome());
    if (running !== null && running.version !== VERSION) await restartDaemon(noRestart, program);
    return;
  }
  const folder = mkdtempSync(join(tmpdir(), 'sympathy-update-'));
  try {
    const script = join(folder, 'install.sh');
    writeFileSync(script, await fetched(INSTALLER));
    process.env.INSTALL_DIR = dirname(program);
    process.env.VERSION = tag;
    process.env.SYMPATHY_UPDATING = '1';
    if ((await run(folder, 'sh', [script])) !== 0) throw new Error('入れ替えに失敗しました。前の版のままです');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  await restartDaemon(noRestart, program);
}
