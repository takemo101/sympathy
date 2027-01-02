// `sympathy service`：ログイン時の自動起動を、登録・解除・起こし直しする（F33）。

import { autostart } from './autostart.ts';
import { only, parseArgs } from './cli-args.ts';
import { USAGE } from './cli-usage.ts';
import { loadConfig } from './config.ts';
import { daemonState, waitDaemon } from './daemon-control.ts';
import { ensureHome } from './files.ts';

/** 起こし直すと、処理中の依頼は失敗の返信になる */
async function assertIdle(home: string, force: boolean): Promise<void> {
  if (force) return;
  const state = await daemonState(home);
  if (state === null || state.busy.length === 0) return;
  throw new Error(
    `処理中の依頼があります（${state.busy.join('、')}）。止めると失敗の返信になります。終わってから実行するか、--force を付けてください`,
  );
}

async function report(home: string): Promise<void> {
  if (await waitDaemon(home)) console.log('常駐が動いています（sympathy status で接続を確かめられます）');
  else throw new Error(`常駐が応えません。${home}/daemon.log を見てください`);
}

/** 自動起動が起こすものと 2 つになると、後の方が起こし直しを繰り返す */
async function assertNotRunningByHand(home: string): Promise<void> {
  if ((await daemonState(home)) !== null)
    throw new Error('常駐が、自動起動でなく動いています。止めてから（前面なら Ctrl-C）実行してください');
}

async function install(force: boolean): Promise<void> {
  const home = ensureHome();
  const config = loadConfig(home);
  // 未ログインの常駐は、起こし直しを繰り返すだけになる
  if (config.hub === null || config.key === null) throw new Error('先に sympathy login <ハブのURL> をしてください');
  const current = await autostart.loaded();
  if (current === null) await assertNotRunningByHand(home);
  else await assertIdle(autostart.registration()?.home ?? home, force);
  autostart.write();
  if (current !== null) await autostart.stop();
  await autostart.start();
  console.log(`ログイン時に常駐を起こすようにしました：${autostart.path()}（SYMPATHY_HOME は ${home}）`);
  await report(home);
  const caveat = await autostart.caveat();
  if (caveat !== null) console.log(caveat);
}

async function uninstall(force: boolean): Promise<void> {
  const found = autostart.registration();
  const current = await autostart.loaded();
  if (found === null && current === null) throw new Error('自動起動は登録されていません');
  if (current !== null) {
    await assertIdle(found?.home ?? ensureHome(), force);
    await autostart.stop();
  }
  await autostart.remove();
  console.log('自動起動をやめて、常駐を止めました（設定と記録は残ります）');
}

async function restart(force: boolean): Promise<void> {
  const found = autostart.registration();
  if (found === null) throw new Error('自動起動が登録されていません（sympathy service install）');
  if ((await autostart.loaded()) === null) {
    await assertNotRunningByHand(found.home);
    await autostart.start();
  } else {
    await assertIdle(found.home, force);
    await autostart.restart();
  }
  await report(found.home);
}

async function status(): Promise<void> {
  const found = autostart.registration();
  const current = await autostart.loaded();
  console.log(found === null ? '自動起動: 登録なし' : `自動起動: 登録あり（${autostart.path()}）`);
  if (found !== null) console.log(`起こすもの: ${found.program}（SYMPATHY_HOME は ${found.home}）`);
  if (current !== null)
    console.log(
      current.pid === null
        ? '状態: 読み込み済み（いまは止まっています）'
        : `状態: 動いています（pid ${String(current.pid)}）`,
    );
  else if (found !== null) console.log('状態: 読み込まれていません（sympathy service restart で起こします）');
}

export async function service(args: readonly string[]): Promise<void> {
  const [action = '', ...rest] = args;
  if (action === 'status' || action === 'plist') {
    only(parseArgs(rest, [], []), 0);
    if (action === 'plist') console.log(autostart.text());
    else await status();
    return;
  }
  if (action !== 'install' && action !== 'uninstall' && action !== 'restart') throw new Error(USAGE);
  const options = parseArgs(rest, [], ['--force']);
  only(options, 0);
  const force = options.values.has('--force');
  if (action === 'install') await install(force);
  else if (action === 'uninstall') await uninstall(force);
  else await restart(force);
}
