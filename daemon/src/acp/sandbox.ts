// エージェントと添付の読み取りを、OS の制限の中で起こす（macOS は Seatbelt、Linux は bubblewrap）。F9。

import { BWRAP, bwrapArgs, bwrapReaderArgs } from './bwrap.ts';
import { readerRules, sandboxRules } from './seatbelt.ts';
import type { SandboxSpec } from './spec.ts';

const SANDBOX_EXEC = '/usr/bin/sandbox-exec';

export interface Sandboxed {
  readonly command: string;
  readonly args: string[];
}

/** `argv`（先頭は実行ファイル）を制限の中で起こす。`inner` は、中からさらに起こすもの（`sympathy mcp`） */
export function sandboxed(spec: SandboxSpec, argv: readonly string[], inner: readonly string[] = []): Sandboxed {
  if (process.platform === 'darwin') return { command: SANDBOX_EXEC, args: ['-p', sandboxRules(spec), ...argv] };
  return { command: BWRAP, args: [...bwrapArgs(spec, [...argv, ...inner]), '--', ...argv] };
}

/**
 * 添えるファイルを写し取るプロセス（dd）の制限。常駐は制限の外で動くので、エージェントの指定した場所は、
 * これをかけて読む：制限はリンクをたどった先で当たるため、確認のあとで差し替えられても、
 * プロジェクトの外・秘密・.git は読めない。書けるのは写し先（先に作っておく）の 1 つだけ。
 */
export function sandboxedReader(
  root: string,
  privateDir: string,
  destination: string,
  argv: readonly string[],
): Sandboxed {
  if (process.platform === 'darwin')
    return { command: SANDBOX_EXEC, args: ['-p', readerRules(root, privateDir, destination), ...argv] };
  return { command: BWRAP, args: [...bwrapReaderArgs(root, destination), '--', ...argv] };
}

/** OS の制限が使えるかを確かめるための実行（`sympathy doctor`）。終了コード 0 なら使える */
export function sandboxProbe(): { name: string; command: string; args: string[]; hint: string } {
  if (process.platform === 'darwin')
    return {
      name: 'sandbox-exec',
      command: SANDBOX_EXEC,
      args: ['-p', '(version 1)(allow default)', '/usr/bin/true'],
      hint: '',
    };
  return {
    name: 'bubblewrap',
    command: BWRAP,
    args: ['--die-with-parent', '--unshare-pid', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', 'true'],
    hint: 'bubblewrap を入れてください（例：sudo apt install bubblewrap）。Ubuntu 23.10 以降は、AppArmor の制限（kernel.apparmor_restrict_unprivileged_userns）も確かめてください',
  };
}
