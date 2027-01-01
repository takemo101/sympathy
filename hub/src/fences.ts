// ` ```html ` のフェンスの番号づけ。画面（枠の置き場）とハブ（枠の文書を配る）が同じ数え方をする
import { Lexer, type Token, type Tokens, walkTokens } from 'marked';

export const fenceLanguage = (token: Tokens.Code): string => token.lang?.trim().split(/\s+/)[0]?.toLowerCase() ?? '';

/** 本文を解析し、html のフェンスを出てくる順に返す。返した `tokens` はそのまま描画に使える */
export function parseMarkdown(markdown: string): { tokens: Token[]; html: Tokens.Code[] } {
  const tokens = new Lexer({ gfm: true, breaks: true }).lex(markdown);
  const html: Tokens.Code[] = [];
  walkTokens(tokens, (token) => {
    if (token.type === 'code' && fenceLanguage(token as Tokens.Code) === 'html') html.push(token as Tokens.Code);
  });
  return { tokens, html };
}
