// `sympathy doctor`：この端末で依頼を受けるのに要るものがそろっているかを調べる（F32）。何も変えない。

import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { AGENTS, type AgentKind } from '../../shared/protocol.ts';
import { locateAgent, searchDirs } from './acp/locate.ts';
import { hasStaleLogin, profileOf } from './acp/profiles.ts';
import { sandboxProbe } from './acp/sandbox.ts';
import { autostart } from './autostart.ts';
import { only, parseArgs } from './cli-args.ts';
import { type Config, loadConfig } from './config.ts';
import { daemonState } from './daemon-control.ts';
import { ensureHome, selfCommand, VERSION } from './files.ts';
import { messageOf } from './json.ts';
import { visible } from './lines.ts';
import { capture } from './process.ts';

interface Report {
  readonly lines: string[];
  /** 直さないと依頼を受けられないもの */
  problems: number;
}

const section = (report: Report, title: string): void => void report.lines.push('', title);
const ok = (report: Report, text: string): void => void report.lines.push(`  ✓ ${text}`);
const warn = (report: Report, text: string): void => void report.lines.push(`  ! ${text}`);
const skip = (report: Report, text: string): void => void report.lines.push(`  - ${text}`);
const bad = (report: Report, text: string): void => {
  report.problems += 1;
  report.lines.push(`  ✗ ${text}`);
};

async function checkMachine(report: Report, config: Config): Promise<void> {
  section(report, 'この端末');
  if (process.platform !== 'darwin' && process.platform !== 'linux')
    bad(report, '常駐プログラムが動くのは macOS と Linux だけです');
  else {
    const sandbox = sandboxProbe();
    const ran = await capture(homedir(), sandbox.command, sandbox.args);
    if (ran.code === 0) ok(report, `OS の制限（${sandbox.name}）が使えます`);
    else {
      bad(report, `OS の制限（${sandbox.name}）が使えません：${visible(ran.err.trim())}`);
      if (sandbox.hint !== '') report.lines.push(`    ${sandbox.hint}`);
    }
  }
  if (config.hub === null || config.key === null) bad(report, 'ハブに未ログインです（sympathy login <ハブのURL>）');
  else ok(report, `ハブ：${config.hub}（端末のキーあり）`);
}

async function checkDaemon(report: Report, home: string): Promise<void> {
  section(report, '常駐');
  const found = autostart.registration();
  if (found === null) warn(report, 'ログイン時の自動起動がありません（sympathy service install）');
  else {
    try {
      if ((await autostart.loaded()) === null)
        warn(report, '自動起動が読み込まれていません（sympathy service restart）');
      else ok(report, 'ログイン時の自動起動を登録しています');
    } catch (e) {
      // 聞けない理由（利用者の systemd に届かないなど）を出して、ほかの診断は続ける
      warn(report, messageOf(e));
    }
    const caveat = await autostart.caveat();
    if (caveat !== null) warn(report, caveat);
    if (found.home !== home) warn(report, `自動起動の常駐は、別の SYMPATHY_HOME（${found.home}）を使います`);
    const own = selfCommand();
    if (own.length === 1 && found.program !== own[0])
      warn(
        report,
        `自動起動は、別の場所の sympathy を起こします（${found.program}）。sympathy service install で登録し直せます`,
      );
  }
  const state = await daemonState(home);
  if (state === null) {
    bad(report, '常駐が動いていません（sympathy service install か sympathy daemon）');
    return;
  }
  if (state.connected) ok(report, `動いていて、ハブに接続中です（端末 ${state.machine}）`);
  else bad(report, `動いていますが、ハブに接続していません。${home}/daemon.log を見てください`);
  if (state.version !== VERSION)
    warn(
      report,
      `動いている常駐の版が違います（${state.version === '' ? '古い版' : state.version}）。sympathy service restart で起こし直してください`,
    );
}

/** 登録に使っているエージェントは無いと失敗、ほかは入っていないことを出すだけ */
function checkAgents(report: Report, config: Config, dirs: readonly string[]): void {
  section(report, 'エージェント（ACP）');
  const used = new Set<AgentKind>(config.projects.map((p) => p.agent));
  let installed = 0;
  for (const agent of AGENTS) {
    const profile = profileOf(agent);
    const located = locateAgent(profile, dirs);
    const name = `${agent}（${profile.label}）`;
    if (located.ok) {
      installed += 1;
      ok(report, `${name}：${located.file}`);
    } else if (used.has(agent)) bad(report, `${name}：${located.why}`);
    else skip(report, `${name}：${located.why}`);
  }
  if (installed === 0) bad(report, '使えるエージェントがありません。どれか 1 つを入れて、ログインしてください');
  if (used.has('claude') && config.claudeToken === null)
    warn(
      report,
      'claude の長期トークンがありません（claude setup-token → sympathy claude-token）。制限の中では、認証の更新を保存できません',
    );
  for (const agent of used) {
    const profile = profileOf(agent);
    if (hasStaleLogin(profile, homedir()))
      warn(report, `${agent} のログインの期限が切れそうです。この端末で起こして更新してください（${profile.login}）`);
  }
}

function checkProjects(report: Report, config: Config): void {
  section(report, '登録したプロジェクト');
  if (config.projects.length === 0) warn(report, 'まだありません（sympathy add <フォルダ> --agent <名前>）');
  for (const p of config.projects) {
    const line = `${p.name}（${p.agent}・${p.access}）${p.path}`;
    if (statSync(p.path, { throwIfNoEntry: false })?.isDirectory() === true) ok(report, line);
    else bad(report, `${line}：フォルダがありません（sympathy remove ${p.name}）`);
  }
}

export async function doctor(args: readonly string[]): Promise<void> {
  only(parseArgs(args, [], []), 0);
  const home = ensureHome();
  let config: Config;
  try {
    config = loadConfig(home);
  } catch (e) {
    throw new Error(`設定が読めません：${messageOf(e)}`);
  }
  const report: Report = { lines: [`sympathy ${VERSION}（SYMPATHY_HOME は ${home}）`], problems: 0 };
  await checkMachine(report, config);
  await checkDaemon(report, home);
  // エージェントは、常駐が使う PATH で探す（自動起動は、登録したときの PATH を使う）
  checkAgents(report, config, searchDirs(autostart.registration()?.searchPath ?? process.env.PATH ?? ''));
  checkProjects(report, config);
  console.log(report.lines.join('\n'));
  if (report.problems > 0) throw new Error(`\n直すものが ${String(report.problems)} 件あります（✗）`);
  console.log('\n問題は見つかりませんでした');
}
