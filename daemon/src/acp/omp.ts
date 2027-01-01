// omp は MCP の道具をコマンドの形で使うので、そのコマンドが sympathy の道具だけかを確かめる。

import { isFields } from '../../../shared/json.ts';
import { textField } from '../json.ts';

// omp が MCP の道具を使うコマンドの形。後ろに書けるのは、シェルが展開も区切りもしない語（文字・数字と `_./:=+-`）・'…'・`@-`（標準入力）だけ
const OMP_ARGS = String.raw`(?: +(?:[\p{L}\p{N}_./:=+-]+|@-(?=\s|$)|'[^']*'))*`;
// 後ろの `2>&1`（出力をまとめるだけ）と `|| true`（何もしない）は、付いていてもよい
const OMP_CALL = String.raw`mcp__sympathy_[a-z_]+${OMP_ARGS}(?: +2>&1)?(?: *\|\| *true)?`;
/** sympathy の道具か、区切りの線を出す echo を、`;` で並べたもの */
const OMP_CALLS = new RegExp(`^${OMP_CALL}(?: *; *(?:${OMP_CALL}|echo${OMP_ARGS}))*\\s*$`, 'u');
/** 道具 1 つに、<<'区切り'（中を展開しない）で入力を渡すもの。`cat <<'区切り' | 道具` の形も。区切りと中身は順に取り出す */
const OMP_HEREDOC = new RegExp(
  String.raw`^(?:${OMP_CALL} *<< *'(\w+)'|cat *<< *'(\w+)' *\| *${OMP_CALL}) *\n([\s\S]*)\n(\w+)\s*$`,
  'u',
);
/** omp のコマンドの道具の入力で、実行の環境を変えない欄（`env`・`cwd` があると、同じ文でも別のものが動きうる） */
const OMP_INPUT_KEYS: readonly string[] = ['command', 'timeout', 'i'];

/** sympathy の道具だけを使うコマンドか。`@`（ファイルを読んで渡す）・`"…"`・ほかのコマンドのあるものは、違う */
export function isOmpSympathyCommand(input: unknown): boolean {
  if (!isFields(input) || !Object.keys(input).every((key) => OMP_INPUT_KEYS.includes(key))) return false;
  const command = textField(input, 'command');
  if (OMP_CALLS.test(command)) return true;
  const found = OMP_HEREDOC.exec(command);
  if (found === null) return false;
  const tag = found[1] || found[2] || '';
  // 入力は、初めの区切りの行で終わる（その後ろがあれば、別のコマンド）
  return tag !== '' && found[4] === tag && !(found[3] ?? '').split('\n').includes(tag);
}
