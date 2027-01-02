// 手元の MCP が CLI をそのまま実行する道具：呼ばせないコマンドと、子プロセスでの実行。

import { selfCommand } from './files.ts';
import { visible } from './lines.ts';
import { data } from './mcp-user-data.ts';
import { capture } from './process.ts';

/** 常駐の実行と、鍵を標準入力から読むものは、道具から呼ばない */
const LOCAL_ONLY = ['login', 'daemon', 'deploy', 'access', 'mcp', 'access-token', 'claude-token', 'service', 'update'];
const CLI_MS = 50_000;

/** 道具から標準入力は渡せない。`-` を通すと、空の内容で上書きする */
export function stdinFree(args: readonly string[]): readonly string[] {
  if (args.includes('-')) throw new Error('- （標準入力）は使えません。内容をそのまま引数にしてください');
  return args;
}

export function commandArgs(args: readonly string[]): readonly string[] {
  const [command = '', action = ''] = args;
  if (LOCAL_ONLY.includes(command)) throw new Error(`${command} は、端末で直接実行してください`);
  if (command === 'admin') throw new Error('管理の操作は sympathy_admin を使ってください');
  if (command === 'artifact' && action === 'publish') throw new Error('公開は publish_artifact を使ってください');
  if (command === 'shared' && (action === 'get' || action === 'put'))
    throw new Error('共有ファイルは get_shared_file と save_shared_file を使ってください');
  if (args.includes('--wait')) throw new Error('返信を待つ依頼は send を使ってください');
  // 大きなファイルは、この道具の時間内に終わらない
  if (args.includes('--file')) throw new Error('添付は send か finish_inbox の files を使ってください');
  return stdinFree(args);
}

/** 自分をもう一度起こして CLI を実行する。出力は、他の人が書いた文字を含むデータ */
export async function runCliTool(args: readonly string[]): Promise<string> {
  const [program = '', ...prefix] = selfCommand();
  // いまのフォルダのまま起こす（受信箱と添付は、フォルダでプロジェクトを決める）
  const { code, out, err } = await capture('.', program, [...prefix, ...args], '', CLI_MS);
  // 途中で打ち切ったら、ハブには届いているかもしれない
  if (code === null) {
    throw new Error(
      '時間内に終わりませんでした。実行されたかは分かりません。やり直す前に、log・workspaces・admin status で確かめてください',
    );
  }
  if (code !== 0) throw new Error(visible(err.trim() || '失敗しました'));
  return out.trim() === '' ? '完了しました' : data('CLI の出力', out.trim());
}
