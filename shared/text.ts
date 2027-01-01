// 人が読んで確かめる文（アプリからの送信、F25）。画面で見えないものを残さない：確かめた文と、送る文を同じにする。
// 見えない文字（制御・書式・字形の選択の追加面）を落とし、長い空白と空行を詰める
export const readable = (text: string): string =>
  text
    .replace(/\r\n?|[\p{Zl}\p{Zp}]/gu, '\n')
    .replace(/[\p{Cc}\p{Cf}]|[\u{E0100}-\u{E01EF}]/gu, (c) => (c === '\n' || c === '\t' ? c : ''))
    .replace(/[^\S\n]{20,}/g, '    ')
    .replace(/\n(?:[^\S\n]*\n){2,}/g, '\n\n');
