// ログイン時の自動起動（Linux の systemd のユーザーサービス）：unit と systemctl。

import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Autostart, Registration } from './autostart.ts';
import { homeDir, readOptional, selfCommand, serviceVariables } from './files.ts';
import { capture } from './process.ts';

const UNIT = 'sympathy.service';

const unitDir = (): string => join(homedir(), '.config/systemd/user');
const unitPath = (): string => join(unitDir(), UNIT);

/** `%` は、unit の中では指定子になる */
const literal = (text: string): string => text.replace(/%/g, '%%');
/** 引用符の中は C の逃がし方で読まれる。`$` は、`ExecStart=:` と `Environment=` では展開されない */
const quoted = (text: string): string => `"${literal(text.replace(/[\\"]/g, '\\$&'))}"`;
const plain = (text: string): string => text.replace(/%%/g, '%').replace(/\\(.)/g, '$1');

/** いまのコマンドと環境で、常駐を起こす unit */
function unitText(): string {
  const home = homeDir();
  const command = [...selfCommand(), 'daemon'].map((a) => quoted(a)).join(' ');
  const environment = serviceVariables(home)
    .map((v) => `Environment=${quoted(`${v.name}=${v.value}`)}\n`)
    .join('');
  // `append:` は引用符を読まず、行の残りがそのまま場所になる
  const log = `append:${literal(home)}/daemon.log`;
  return `[Unit]
Description=sympathy daemon

[Service]
ExecStart=:${command}
${environment}Restart=on-failure
RestartSec=30
StandardOutput=${log}
StandardError=${log}

[Install]
WantedBy=default.target`;
}

const variable = (text: string, name: string): string | null => {
  const found = new RegExp(`^Environment="${name}=((?:\\\\.|[^"\\\\])*)"$`, 'm').exec(text)?.[1];
  return found === undefined ? null : plain(found);
};

function registration(): Registration | null {
  const text = readOptional(unitPath());
  if (text === null) return null;
  const program = /^ExecStart=:"((?:\\.|[^"\\])*)"/m.exec(text)?.[1] ?? '';
  return {
    program: plain(program),
    home: variable(text, 'SYMPATHY_HOME') ?? join(homedir(), '.sympathy'),
    searchPath: variable(text, 'PATH'),
  };
}

/** 利用者の systemd に頼む。できなければ、直し方の分かる失敗にする */
async function systemctl(step: string, args: readonly string[]): Promise<string> {
  const ran = await capture(homedir(), 'systemctl', ['--user', ...args]);
  if (ran.code === 0) return ran.out;
  if (ran.code === null)
    throw new Error('systemctl を実行できません。自動起動には systemd が要ります（sympathy daemon は手で動かせます）');
  const why = ran.err.trim();
  // `su` や、ログインしていない利用者では、利用者ごとの systemd に届かない
  if (/Failed to connect to .*bus/.test(why))
    throw new Error(
      `利用者の systemd に接続できません（${why}）。その利用者でログインし直すか、loginctl enable-linger のあと XDG_RUNTIME_DIR=/run/user/$(id -u) を指定してください`,
    );
  throw new Error(`systemctl の${step}に失敗しました：${why}`);
}

async function loaded(): Promise<{ pid: number | null } | null> {
  const out = await systemctl('状態の確認', ['show', UNIT, '--property=ActiveState,UnitFileState,MainPID']);
  // 有効にしてあれば止まっていても、無効でも動いていれば、読み込まれている
  if (!/^(ActiveState=(active|activating|reloading)|UnitFileState=enabled)$/m.test(out)) return null;
  const pid = Number(/^MainPID=(\d+)$/m.exec(out)?.[1] ?? '0');
  return { pid: pid === 0 ? null : pid };
}

async function start(): Promise<void> {
  await systemctl('読み直し', ['daemon-reload']);
  await systemctl('登録', ['enable', '--now', UNIT]);
}

async function stop(): Promise<void> {
  // unit のファイルを先に消されていると、`disable` は断られて、常駐が残る
  await systemctl('解除', existsSync(unitPath()) ? ['disable', '--now', UNIT] : ['stop', UNIT]);
}

async function restart(): Promise<void> {
  await systemctl('起こし直し', ['restart', UNIT]);
}

function write(): void {
  mkdirSync(unitDir(), { recursive: true });
  writeFileSync(unitPath(), `${unitText()}\n`, { mode: 0o644 });
}

async function remove(): Promise<void> {
  rmSync(unitPath(), { force: true });
  await systemctl('読み直し', ['daemon-reload']);
}

/** linger が無いと、利用者の systemd はログアウトで終わる。有効にするかは利用者が決める */
async function caveat(): Promise<string | null> {
  const user = (await capture(homedir(), 'id', ['-un'])).out.trim();
  const ran = await capture(homedir(), 'loginctl', ['show-user', user, '--property=Linger']);
  if (ran.out.trim() === 'Linger=yes') return null;
  return 'ログアウトすると常駐も止まります。ログインしていない間も動かすには loginctl enable-linger を実行してください';
}

export const systemd: Autostart = {
  path: unitPath,
  text: unitText,
  registration,
  loaded,
  write,
  start,
  stop,
  restart,
  remove,
  caveat,
};
