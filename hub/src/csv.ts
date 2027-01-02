// CSV・TSV の読み取り（RFC 4180）。引用の中の区切り・改行・`""` を扱う。
// 壊れた入力も表示はしたいので、断らずに読めるだけ読む

/** 画面に組む値の数の上限。短い値ばかりの表は、1MB でも要素が多くなりすぎる */
export const CELLS_MAX = 20_000;

export interface ParsedTable {
  readonly rows: string[][];
  /** 上限を超えたので、途中まで */
  readonly truncated: boolean;
}

export function parseTable(text: string, delimiter: ',' | '\t'): ParsedTable {
  const rows: string[][] = [];
  // 引用の外で、値の終わりになる文字
  const end = delimiter === ',' ? /[,\r\n]/g : /[\t\r\n]/g;
  let row: string[] = [];
  let at = 0;
  let cells = 0;
  while (at < text.length) {
    if (cells === CELLS_MAX) {
      if (row.length > 0) rows.push(row);
      return { rows, truncated: true };
    }
    cells += 1;
    let value = '';
    // 引用は、値の先頭にあるときだけ。途中の `"` はただの文字
    if (text[at] === '"') {
      at += 1;
      for (;;) {
        const quote = text.indexOf('"', at);
        if (quote < 0) {
          value += text.slice(at);
          at = text.length;
          break;
        }
        value += text.slice(at, quote);
        at = quote + 1;
        if (text[at] !== '"') break;
        value += '"';
        at += 1;
      }
    }
    end.lastIndex = at;
    const stop = end.exec(text)?.index ?? text.length;
    row.push(value + text.slice(at, stop));
    at = stop + 1;
    if (text[stop] === delimiter) {
      // 区切りで終わる入力は、最後に空の値がある
      // 上限ちょうどなら、足さない
      if (at === text.length && cells < CELLS_MAX) row.push('');
      else continue;
    }
    if (text[stop] === '\r' && text[at] === '\n') at += 1;
    rows.push(row);
    row = [];
  }
  // 引用を閉じた直後に入力が終わった場合などの、書きかけの行
  if (row.length > 0) rows.push(row);
  return { rows, truncated: false };
}
