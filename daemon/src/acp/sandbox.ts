// エージェントと添付の読み取りを、OS の制限の中で起こす（macOS は Seatbelt、Linux は bubblewrap）。F9。

import { BWRAP, bwrapArgs, bwrapReaderArgs } from './bwrap.ts';
import { readerRules, sandboxRules } from './seatbelt.ts';
import type { SandboxSpec } from './spec.ts';

const SANDBOX_EXEC = '/usr/bin/sandbox-exec';

export interface Sandboxed {
  readonly command: string;
  readonly args: string[];
}

/** `argv`（先頭は実行ファイル）を制限の中で起こす。`inner` は、中からさらに起こす実行ファイル（`sympathy mcp`） */
export function sandboxed(spec: SandboxSpec, argv: readonly string[], inner: readonly string[] = []): Sandboxed {
  if (process.platform === 'darwin') return { command: SANDBOX_EXEC, args: ['-p', sandboxRules(spec), ...argv] };
  return { command: BWRAP, args: [...bwrapArgs(spec, [argv[0] ?? '', ...inner]), '--', ...argv] };
}

/**
 * `$1` を 1 回だけ開き、開いたものの実の場所を 1 行で出して、`y` が来てから `$2` に `$3` 塊まで写す。
 * 添えてよいかを確かめる前に、中身を読まない
 */
const READ_OPENED = [
  'exec 3< "$1" || exit 1',
  'readlink "/proc/$$/fd/3" || exit 1',
  'read -r answer && [ "$answer" = y ] && [ -f "/proc/$$/fd/3" ] || exit 1',
  'exec /bin/dd of="$2" bs=1048576 count="$3" <&3',
].join('\n');

export interface SandboxedReader extends Sandboxed {
  /** 標準出力に出る実の場所を確かめて、標準入力に `y` か `n` を返す */
  readonly asks: boolean;
}

/**
 * 添えるファイル `source` を `destination`（先に作っておく）へ写し取るプロセス。常駐は制限の外で動くので、
 * エージェントの指定した場所は、制限の中で読む。確認のあとで差し替えられても、読めてはいけないものを渡さない：
 * macOS は制限がリンクをたどった先で当たる。Linux は、開いたファイルの実の場所を呼ぶ側に確かめさせる
 */
export function sandboxedReader(
  root: string,
  privateDir: string,
  source: string,
  destination: string,
  blocks: number,
): SandboxedReader {
  if (process.platform === 'darwin')
    return {
      command: SANDBOX_EXEC,
      args: [
        '-p',
        readerRules(root, privateDir, destination),
        '/bin/dd',
        `if=${source}`,
        `of=${destination}`,
        'bs=1048576',
        `count=${String(blocks)}`,
      ],
      asks: false,
    };
  const read = ['/bin/sh', '-c', READ_OPENED, 'sh', source, destination, String(blocks)];
  return { command: BWRAP, args: [...bwrapReaderArgs(root, destination), '--', ...read], asks: true };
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
