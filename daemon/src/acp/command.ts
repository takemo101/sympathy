// コマンドが「プロジェクトの中を読む・探すだけ」と言い切れるか。
// codex はファイルもシェルで読み、こちらの OS の制限の中では自分の制限を重ねられないので、実行の前に確認を求めてくる。
// 読み取り専用の OS の制限は、ホームの読み取りとネットワークを塞がないので、許すのはここで形を確かめられたものだけ。
// エージェントの分類（読み取り・検索）は信じない。分からない字・指定・コマンドは、すべて許さない。

import { resolve } from 'node:path';
import { isFields } from '../../../shared/json.ts';
import { textField } from '../json.ts';

/** `..` を含むか。リンクの先から戻ると文字の上の親と違うので、読む場所としては通さない */
export const hasParentSegment = (path: string): boolean => /(?:^|\/)\.\.(?:\/|$)/.test(path);

/** `|`・`&&`・`||`・`;`・改行で区切った、語の並び。シェルが展開・解釈しうる字があれば null */
function splitCommand(command: string): string[][] | null {
  const segments: string[][] = [];
  let words: string[] = [];
  let word: string | null = null;
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i] ?? '';
    if (c === "'" || c === '"') {
      const end = command.indexOf(c, i + 1);
      if (end < 0) return null;
      const inner = command.slice(i + 1, end);
      // "…" の中は、zsh が $ ` \ ! を解釈する
      if (/\p{Cc}/u.test(inner) || (c === '"' && /[$`\\!]/.test(inner))) return null;
      word = `${word ?? ''}${inner}`;
      i = end;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\n' || c === '|' || c === '&' || c === ';') {
      if (word !== null) words.push(word);
      word = null;
      if (c === ' ' || c === '\t') continue;
      if (c === '\n') {
        // 空行と、`|`・`&&` のあとの改行は、区切りを足さない
        if (words.length > 0) segments.push(words);
        words = [];
        continue;
      }
      const double = command[i + 1] === c;
      if ((c === '&' && !double) || (c === ';' && double) || words.length === 0) return null;
      segments.push(words);
      words = [];
      if (double) i += 1;
      continue;
    }
    if (word === null) {
      // `find -exec` の終わりと、見つけた場所の入る所。どちらも展開されない
      const literal = /^(?:\\;|\{\})(?=$|[ \t\n|&;])/.exec(command.slice(i));
      if (literal !== null) {
        words.push(literal[0] === '{}' ? '{}' : ';');
        i += literal[0].length - 1;
        continue;
      }
      // 標準エラーを捨てる・まとめるのは、ファイルへの書き込みではない
      const discard = /^(?:2>\/dev\/null|2>&1)(?=$|[ \t\n|&;])/.exec(command.slice(i));
      if (discard !== null) {
        i += discard[0].length - 1;
        continue;
      }
      // 語の頭の = は、zsh がコマンドの場所に展開する
      if (c === '=') return null;
    }
    if (!/[\p{L}\p{N}_./\-,:+@%=]/u.test(c)) return null;
    word = `${word ?? ''}${c}`;
  }
  if (word !== null) words.push(word);
  if (words.length > 0) segments.push(words);
  return segments.length === 0 ? null : segments;
}

interface Options {
  /** 値を取らない 1 字の指定（`-la` のようにまとめられる） */
  readonly letters: string;
  /** 値を取らない長い指定 */
  readonly long: readonly string[];
  /** 値を取る指定 */
  readonly valued: readonly string[];
  /** 値を `=` で付けたときだけ取る長い指定。次の語を値と数えると、その語（読む場所）を検査し損ねる */
  readonly attached?: readonly string[];
  /** `-20` の形 */
  readonly numeric?: boolean;
  /**
   * 読む場所の後ろに書いた指定も、指定として扱う（`rg`・`grep`）。ほかは、実装で扱いが分かれる
   * （macOS の `head`・`tail` はファイル名とみなし、`sort` は指定とみなす）ので、後ろの指定は断る
   */
  readonly permutes?: boolean;
}

interface Parsed {
  readonly positional: string[];
  readonly used: Set<string>;
}

/** 知っている指定だけでできていれば、指定でない語を返す */
function parseOptions(args: readonly string[], options: Options): Parsed | null {
  const positional: string[] = [];
  const used = new Set<string>();
  let literal = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (literal || arg === '-' || !arg.startsWith('-')) positional.push(arg);
    else if (options.permutes !== true && positional.length > 0) return null;
    else if (arg === '--') literal = true;
    else if (options.numeric === true && /^-\d+$/.test(arg)) continue;
    else if (arg.startsWith('--')) {
      const equals = arg.indexOf('=');
      const name = equals < 0 ? arg : arg.slice(0, equals);
      used.add(name);
      if (options.valued.includes(name)) {
        if (equals < 0) i += 1;
      } else if (options.attached?.includes(name) !== true && (equals >= 0 || !options.long.includes(name))) {
        return null;
      }
    } else {
      const first = arg.slice(0, 2);
      if (options.valued.includes(first)) {
        used.add(first);
        if (arg.length === 2) i += 1;
      } else {
        for (const letter of arg.slice(1)) {
          if (!options.letters.includes(letter)) return null;
          used.add(`-${letter}`);
        }
      }
    }
  }
  return { positional, used };
}

const PLAIN: Readonly<Record<string, Options>> = {
  cat: { letters: 'nbsvet', long: [], valued: [] },
  head: { letters: '', long: [], valued: ['-n', '-c'], numeric: true },
  tail: { letters: '', long: [], valued: ['-n', '-c'], numeric: true },
  nl: { letters: '', long: [], valued: ['-b'] },
  wc: { letters: 'lwcmL', long: [], valued: [] },
  ls: { letters: '1aAlhFtrSGdR', long: [], valued: [] },
  // -o（書き出し）と --compress-program（別のプログラムを起こす）は入れない
  sort: { letters: 'rnufVbdhM', long: [], valued: ['-k', '-t'] },
};

// -L・--follow（リンクの先を追う）、--pre・-z（別のプログラムを起こす）は入れない
const RG: Options = {
  permutes: true,
  letters: 'niSsFwxclvoHINU',
  long: [
    '--files',
    '--hidden',
    '--no-ignore',
    '--heading',
    '--no-heading',
    '--line-number',
    '--no-line-number',
    '--column',
    '--smart-case',
    '--ignore-case',
    '--case-sensitive',
    '--fixed-strings',
    '--word-regexp',
    '--count',
    '--files-with-matches',
    '--invert-match',
    '--only-matching',
    '--no-messages',
    '--with-filename',
    '--no-filename',
    '--trim',
  ],
  valued: [
    '-g',
    '--glob',
    '--iglob',
    '-t',
    '--type',
    '-T',
    '--type-not',
    '-A',
    '-B',
    '-C',
    '-m',
    '--max-count',
    '-d',
    '--max-depth',
    '-e',
    '--regexp',
    '-M',
    '--max-columns',
    '--color',
    '--sort',
  ],
};

// -R・-S は、実装によってリンクの先を追うので入れない
const GREP: Options = {
  permutes: true,
  letters: 'nirFwxclLvEGHhosIq',
  long: [
    '--line-number',
    '--ignore-case',
    '--recursive',
    '--fixed-strings',
    '--extended-regexp',
    '--word-regexp',
    '--files-with-matches',
    '--count',
  ],
  valued: ['-A', '-B', '-C', '-m', '-e', '--include', '--exclude', '--exclude-dir'],
  attached: ['--color'],
};

function findTargets(args: readonly string[]): string[] | null {
  let at = 0;
  while (at < args.length && !(args[at] ?? '').startsWith('-')) at += 1;
  const paths = args.slice(0, at);
  let filesOnly = false;
  let branched = false;
  while (at < args.length) {
    const predicate = args[at] ?? '';
    if (predicate === '-o' || predicate === '-not') {
      branched = true;
      at += 1;
    } else if (predicate === '-a' || predicate === '-print' || predicate === '-prune') at += 1;
    else if (predicate === '-type') {
      filesOnly = filesOnly || args[at + 1] === 'f';
      at += 2;
    } else if (['-maxdepth', '-mindepth', '-name', '-iname', '-path'].includes(predicate)) at += 2;
    else if (predicate === '-exec') {
      // 通常のファイルだけ（リンクは、外を指していても辿ってしまう）に、読むだけのコマンドを当てる形だけ
      let end = at + 1;
      while (end < args.length && args[end] !== '+' && args[end] !== ';') end += 1;
      const run = args.slice(at + 1, end);
      const reader = run[0] ?? '';
      if (!filesOnly || branched || end === args.length || run[run.length - 1] !== '{}') return null;
      if (reader !== 'cat' && reader !== 'head' && reader !== 'tail' && reader !== 'wc') return null;
      const options = PLAIN[reader];
      if (options === undefined || parseOptions(run.slice(1, -1), options)?.positional.length !== 0) return null;
      at = end + 1;
    } else return null;
  }
  return paths;
}

/** その 1 つのコマンドが読むだけなら、読む場所（指定がなければ空）。そうでなければ null */
function readTargets(words: readonly string[]): string[] | null {
  const name = words[0] ?? '';
  const args = words.slice(1);
  if (name === 'echo' || name === 'true') return [];
  if (name === 'pwd') return args.length === 0 ? [] : null;
  if (name === 'sed') {
    const parsed = parseOptions(args, { letters: 'n', long: [], valued: [] });
    // 行の表示（`1,200p`）だけ。w・e などの命令は書き込み・実行になる
    const print = /^(?:\d+|\$)(?:,(?:\d+|\$))?p(?:;(?:\d+|\$)(?:,(?:\d+|\$))?p)*$/;
    if (parsed === null || !parsed.used.has('-n') || !print.test(parsed.positional[0] ?? '')) return null;
    return parsed.positional.slice(1);
  }
  if (name === 'rg' || name === 'grep') {
    const parsed = parseOptions(args, name === 'rg' ? RG : GREP);
    if (parsed === null) return null;
    const { used, positional } = parsed;
    const patternGiven = used.has('--files') || used.has('-e') || used.has('--regexp');
    return patternGiven ? positional : positional.slice(1);
  }
  if (name === 'find') return findTargets(args);
  if (name === 'uniq') {
    // 2 つ目の場所は、書き出し先になる
    const parsed = parseOptions(args, { letters: 'cdui', long: [], valued: [] });
    return parsed === null || parsed.positional.length > 1 ? null : parsed.positional;
  }
  const options = PLAIN[name];
  if (options === undefined) return null;
  return parseOptions(args, options)?.positional ?? null;
}

/**
 * 確認の入力（`{command, cwd}`）が、読むだけのコマンドか。
 * isReadable は、そのパスがプロジェクトの中の秘密でないものか（実パスで見る）
 */
export function isReadCommand(input: unknown, isReadable: (path: string) => boolean): boolean {
  // 追加の権限・ネットワークの欄があるものは、読むだけの確認ではない
  if (!isFields(input) || Object.keys(input).some((key) => key !== 'command' && key !== 'cwd')) return false;
  const cwd = textField(input, 'cwd');
  const segments = splitCommand(textField(input, 'command'));
  if (cwd === '' || segments === null || !isReadable(cwd)) return false;
  return segments.every((words) => {
    const targets = readTargets(words);
    const within = targets?.every(
      (target) => target === '-' || (!hasParentSegment(target) && isReadable(resolve(cwd, target))),
    );
    return within === true;
  });
}
