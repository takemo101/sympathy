// ファイルを見る画面。なくても、中身はエスケープした文字のまま読める
import { codeView } from './code.ts';
import { renderBody } from './render.ts';

const markdown = document.querySelector<HTMLElement>('[data-markdown]');
// 発言ではないので、HTML のフェンスは枠にせず、コードとして出す
if (markdown !== null) renderBody(markdown, null);

const code = document.querySelector<HTMLElement>('pre[data-code]');
if (code !== null) code.replaceWith(codeView(code.textContent ?? '', code.dataset.code));
