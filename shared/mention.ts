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
