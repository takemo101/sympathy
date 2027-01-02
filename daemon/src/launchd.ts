// ログイン時の自動起動（macOS の launchd）：plist と launchctl。

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Autostart, Registration } from './autostart.ts';
import { homeDir, readOptional, selfCommand, serviceVariables } from './files.ts';
import { capture } from './process.ts';

const LABEL = 'dev.sympathy.daemon';

const plistPath = (): string => join(homedir(), 'Library/LaunchAgents', `${LABEL}.plist`);

const xml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const plain = (text: string): string => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** いまのコマンドと環境で、常駐を起こす plist */
function plistText(): string {
  const home = homeDir();
  const program = [...selfCommand(), 'daemon'].map((a) => `    <string>${xml(a)}</string>`).join('\n');
  const environment = serviceVariables(home)
    .map((v) => `    <key>${xml(v.name)}</key>\n    <string>${xml(v.value)}</string>`)
    .join('\n');
  const log = xml(`${home}/daemon.log`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${program}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${environment}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>30</integer>
  <key>StandardOutPath</key>
  <string>${log}</string>
  <key>StandardErrorPath</key>
  <string>${log}</string>
</dict>
</plist>`;
}

const plistValue = (text: string, key: string): string | null => {
  const found = new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(text)?.[1];
  return found === undefined ? null : plain(found);
};

function registration(): Registration | null {
  const text = readOptional(plistPath());
  if (text === null) return null;
  const program = /<key>ProgramArguments<\/key>\s*<array>\s*<string>([^<]*)<\/string>/.exec(text)?.[1] ?? '';
  return {
    program: plain(program),
    home: plistValue(text, 'SYMPATHY_HOME') ?? join(homedir(), '.sympathy'),
    searchPath: plistValue(text, 'PATH'),
  };
}

async function launchctl(args: readonly string[]): Promise<{ code: number | null; out: string; err: string }> {
  return capture(homedir(), 'launchctl', args);
}

/** launchd の宛先（この利用者の画面のログイン） */
async function domain(): Promise<string> {
  const ran = await capture(homedir(), 'id', ['-u']);
  if (ran.code !== 0) throw new Error('利用者の番号（id -u）が分かりません');
  return `gui/${ran.out.trim()}`;
}

async function loaded(): Promise<{ pid: number | null } | null> {
  const ran = await launchctl(['print', `${await domain()}/${LABEL}`]);
  if (ran.code !== 0) return null;
  const pid = /\bpid = (\d+)/.exec(ran.out)?.[1];
  return { pid: pid === undefined ? null : Number(pid) };
}

const must = (step: string, ran: { code: number | null; err: string }): void => {
  if (ran.code !== 0) throw new Error(`launchctl の${step}に失敗しました：${ran.err.trim()}`);
};

async function bootout(): Promise<void> {
  must('解除', await launchctl(['bootout', `${await domain()}/${LABEL}`]));
}

/** 直前に解除すると、launchd の片付けが終わるまで断られるので、少し待って繰り返す */
const BOOTSTRAP_TRIES = 20;

async function bootstrap(): Promise<void> {
  const target = await domain();
  // 利用者が前に無効にしていると、登録しても起きない
  await launchctl(['enable', `${target}/${LABEL}`]);
  for (let i = 1; ; i += 1) {
    const ran = await launchctl(['bootstrap', target, plistPath()]);
    if (ran.code === 0) return;
    if (i === BOOTSTRAP_TRIES) must('登録', ran);
    const pause = Promise.withResolvers<void>();
    setTimeout(pause.resolve, 250);
    await pause.promise;
  }
}

async function kickstart(): Promise<void> {
  must('起こし直し', await launchctl(['kickstart', '-k', `${await domain()}/${LABEL}`]));
}

function writePlist(): void {
  mkdirSync(join(homedir(), 'Library/LaunchAgents'), { recursive: true });
  writeFileSync(plistPath(), `${plistText()}\n`, { mode: 0o644 });
}

async function removePlist(): Promise<void> {
  rmSync(plistPath(), { force: true });
}

export const launchd: Autostart = {
  path: plistPath,
  text: plistText,
  registration,
  loaded,
  write: writePlist,
  start: bootstrap,
  stop: bootout,
  restart: kickstart,
  remove: removePlist,
  // ログインしている間だけ動くのは、macOS では当たり前なので、言わない
  caveat: async () => null,
};
