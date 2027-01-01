// 本文の `@<機械>/<プロジェクト>`（F12 のメンション・F15 の端末どうしの会話）。
// 画面（宛先の指定と印）とハブ（配る相手）が同じ数え方をする。

/** 直前が英数字などなら、メールアドレスなどの一部 */
export const BEFORE_MENTION = '(?<![A-Za-z0-9_.@-])';
export const MENTION = new RegExp(`${BEFORE_MENTION}@([a-z0-9][a-z0-9_-]*/[a-z0-9][a-z0-9_-]*)(?![a-z0-9_/-])`, 'g');
/** コードと引用に書いた `@…` は、宛先の指定にしない */
const IGNORED = /```[\s\S]*?(?:```|(?![\s\S]))|`[^`\n]*`|^[ \t]*>.*$/gm;

/** 本文で指定している宛先 */
export function mentionsIn(body: string): Set<string> {
  return new Set([...body.replace(IGNORED, ' ').matchAll(MENTION)].map((m) => m[1] ?? ''));
}

/** 直後がこれなら、名前の続き（`#a.md` は `#a.mdx` を指さない） */
const NAME_CONTINUES = /[A-Za-z0-9_.-]/;

/** 本文の中の `#<名前>` の 1 か所 */
interface SharedRef {
  readonly name: string;
  readonly start: number;
  readonly end: number;
}

/**
 * `names` にある共有ファイル（F31）を指す場所。コードと引用の中は数えない。
 * 名前には空白や日本語も使えるので、長い名前から先に当てる
 */
function sharedRefSpans(body: string, names: readonly string[]): SharedRef[] {
  // 位置がずれないように、数えない所は同じ長さの空白にする
  const text = body.replace(IGNORED, (ignored) => ' '.repeat(ignored.length));
  const longest = [...names].sort((a, b) => b.length - a.length);
  const found: SharedRef[] = [];
  for (let at = text.indexOf('#'); at >= 0; at = text.indexOf('#', at + 1)) {
    const name = longest.find((n) => text.startsWith(n, at + 1) && !isContinued(text, at + 1 + n.length));
    if (name !== undefined) found.push({ name, start: at, end: at + 1 + name.length });
  }
  return found;
}

/** 本文の `#<名前>` が指す共有ファイル（現れた順） */
export function sharedRefsIn(body: string, names: readonly string[]): string[] {
  return [...new Set(sharedRefSpans(body.normalize('NFC'), names).map((ref) => ref.name))];
}

/** 本文から、その共有ファイルの指定を消す。続く空白も 1 つ消す */
export function withoutSharedRef(body: string, names: readonly string[], name: string): string {
  let result = body.normalize('NFC');
  // 後ろから消すと、前の位置がずれない
  for (const ref of sharedRefSpans(result, names).reverse()) {
    if (ref.name !== name) continue;
    const end = result[ref.end] === ' ' ? ref.end + 1 : ref.end;
    result = result.slice(0, ref.start) + result.slice(end);
  }
  return result;
}

/** 文末の `.` は、名前の続きではない */
function isContinued(text: string, end: number): boolean {
  const next = text[end] ?? '';
  if (next === '.') return NAME_CONTINUES.test(text[end + 1] ?? '');
  return NAME_CONTINUES.test(next);
}
