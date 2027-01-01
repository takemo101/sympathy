// コードの表示：行番号と色分け。入力は文字だけで、出力の HTML は highlight.js がエスケープして組む
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import go from 'highlight.js/lib/languages/go';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

const LANGUAGES = { bash, css, diff, go, javascript, json, markdown, python, rust, sql, swift, typescript, xml, yaml };
for (const [name, language] of Object.entries(LANGUAGES)) hljs.registerLanguage(name, language);

/** 行番号つきのコード。知らない言語は、色を付けずに出す */
export function codeView(source: string, language: string | undefined): HTMLElement {
  const text = source.replace(/\n$/, '');
  const view = document.createElement('div');
  view.className = 'codeview';
  const gutter = document.createElement('pre');
  gutter.className = 'gutter';
  gutter.setAttribute('aria-hidden', 'true');
  gutter.textContent = text
    .split('\n')
    .map((_, i) => i + 1)
    .join('\n');
  const pre = document.createElement('pre');
  const code = document.createElement('code');
  if (language !== undefined && hljs.getLanguage(language) !== undefined) {
    code.innerHTML = hljs.highlight(text, { language, ignoreIllegals: true }).value;
  } else code.textContent = text;
  pre.append(code);
  view.append(gutter, pre);
  return view;
}
