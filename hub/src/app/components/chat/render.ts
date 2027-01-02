// 本文（エージェントが書いた非信頼の Markdown）を、無害化した DOM にする（ADR-0012）。
// 順序は「marked → DOMPurify → 画面の部品を足す」。部品は無害化の後で作るので、本文からは偽れない
import DOMPurify, { type Config } from 'dompurify';
import { Parser, Renderer, type Tokens } from 'marked';
import { parseMarkdown } from '../../../fences.ts';
import { codeView } from './code.ts';
import { copyButton } from './copy.ts';
import { el } from './dom.ts';
import { markMentions } from './mention.ts';

const PURIFY: Config = {
  USE_PROFILES: { html: true, svg: true, svgFilters: true },
  FORBID_TAGS: [
    'style',
    'script',
    'iframe',
    'form',
    'input',
    'button',
    'textarea',
    'select',
    'option',
    'object',
    'embed',
    'link',
    'meta',
    'base',
    'dialog',
    'audio',
    'video',
    'source',
    'picture',
  ],
  // `popover` などは、この画面の部品を本文から操れる。`data-*` は下の印だけを許す
  FORBID_ATTR: ['style', 'srcset', 'background', 'ping', 'formaction', 'popover', 'popovertarget', 'autofocus'],
  ALLOW_DATA_ATTR: false,
};

/** 本文の HTML が同じ属性を書いても混ざらないように、この読み込みだけの値にする */
// `randomUUID` は https か localhost でしか使えない
const FRAME_MARK = `${crypto.getRandomValues(new Uint32Array(4)).join('.')}_`;

const renderer = new Renderer();
// `input` は無害化で落ちるので、文字の印にする
renderer.checkbox = ({ checked }) => (checked ? '☑ ' : '☐ ');
const plainCode = renderer.code.bind(renderer);

/** 大きさを `viewBox` で持たない図は、狭い列で切れる */
function fitSvg(svg: Element): void {
  const width = Number.parseFloat(svg.getAttribute('width') ?? '');
  const height = Number.parseFloat(svg.getAttribute('height') ?? '');
  if (!svg.hasAttribute('viewBox') && width > 0 && height > 0 && !svg.getAttribute('width')?.includes('%')) {
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  }
}

const ALERTS: Record<string, string> = {
  note: 'メモ',
  tip: 'ヒント',
  important: '重要',
  warning: '警告',
  caution: '注意',
};

/** GitHub の注意書き（引用の 1 行目が `[!NOTE]` など） */
function callout(quote: Element): void {
  const first = quote.querySelector(':scope > p')?.firstChild;
  if (!(first instanceof Text)) return;
  const match = /^\[!(note|tip|important|warning|caution)\][ \t]*(\n|$)/i.exec(first.data);
  if (match === null) return;
  const next = first.nextSibling;
  if (match[2] === '' && next !== null && next.nodeName !== 'BR') return;
  const kind = (match[1] ?? '').toLowerCase();
  first.data = first.data.slice(match[0].length);
  if (first.data === '' && next?.nodeName === 'BR') next.remove();
  quote.classList.add('callout', `callout-${kind}`);
  quote.prepend(el('div', 'callout-title', ALERTS[kind]));
}

function secureLinks(root: DocumentFragment): void {
  for (const link of root.querySelectorAll('a')) {
    // SVG の中のリンクは `xlink:href` も使う
    const href = link.getAttribute('href') ?? link.getAttribute('xlink:href') ?? '';
    link.removeAttribute('xlink:href');
    if (/^(https?:|mailto:)/i.test(href)) {
      link.setAttribute('href', href);
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
    } else if (!href.startsWith('#')) {
      // 相対の path は、この管理画面の操作へのリンクになりうる
      link.removeAttribute('href');
    }
  }
}

function blockExternalImages(root: DocumentFragment): void {
  for (const img of root.querySelectorAll('img')) {
    if (/^data:image\//i.test(img.getAttribute('src') ?? '')) continue;
    img.replaceWith(el('span', 'blocked', `[外部の画像は表示しません: ${img.alt || img.getAttribute('src') || ''}]`));
  }
  for (const node of root.querySelectorAll('image, feImage, use')) {
    const href = node.getAttribute('href') ?? node.getAttribute('xlink:href') ?? '';
    if (!href.startsWith('#') && !href.startsWith('data:image/')) node.remove();
  }
}

function sanitize(html: string): DocumentFragment {
  const template = document.createElement('template');
  template.innerHTML = DOMPurify.sanitize(html, { ...PURIFY, ADD_ATTR: ['data-frame'] });
  const fragment = template.content;
  // 本文の class で、画面の部品の見た目をまねさせない
  for (const node of fragment.querySelectorAll('[class]')) {
    const language = node.tagName === 'CODE' ? /^language-[\w-]+$/.exec(node.getAttribute('class') ?? '')?.[0] : null;
    if (language) node.setAttribute('class', language);
    else node.removeAttribute('class');
  }
  // 本文の id が、画面の要素と重ならないようにする（SVG の中の参照には必要なので残す）
  for (const node of fragment.querySelectorAll('[id], [name]')) {
    if (node.closest('svg') === null) {
      node.removeAttribute('id');
      node.removeAttribute('name');
    }
  }
  secureLinks(fragment);
  blockExternalImages(fragment);
  for (const svg of fragment.querySelectorAll('svg')) fitSvg(svg);
  return fragment;
}

/** 図の描画は 1 つずつ（mermaid の設定は全体で 1 つ） */
let queue: Promise<void> = Promise.resolve();
let diagrams = 0;

/** 描いた図と、その元。配色を切り替えたら描き直す */
const drawn = new Map<HTMLElement, string>();
addEventListener('sympathy:theme', () => {
  for (const [box, source] of drawn) {
    if (box.isConnected) drawMermaid(box, source);
    else drawn.delete(box);
  }
});

// 枠の中身が知らせる高さ。送り主の枠を確かめ、数だけを使う
addEventListener('message', (event) => {
  const height = (event.data as { sympathyHeight?: unknown } | null)?.sympathyHeight;
  if (typeof height !== 'number' || !Number.isFinite(height)) return;
  for (const frame of document.querySelectorAll<HTMLIFrameElement>('.htmlbox iframe')) {
    if (frame.contentWindow !== event.source) continue;
    frame.style.height = `${Math.min(Math.max(height, 60), 640)}px`;
  }
});

/** いま暗い配色で出しているか（手動の指定は `data-theme`、なければシステム） */
const dark = (): boolean => {
  const theme = document.documentElement.dataset.theme;
  return theme === undefined ? matchMedia('(prefers-color-scheme: dark)').matches : theme === 'dark';
};

function drawMermaid(box: HTMLElement, source: string): void {
  drawn.set(box, source);
  queue = queue.then(async () => {
    const id = `mermaid-${++diagrams}`;
    try {
      const { default: mermaid } = await import('mermaid');
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: dark() ? 'dark' : 'neutral',
        // 既定の光る影は、暗い地で縁が滲む
        look: 'classic',
        themeVariables: { dropShadow: 'none' },
      });
      const { svg } = await mermaid.render(id, source);
      box.innerHTML = svg;
    } catch {
      document.getElementById(`d${id}`)?.remove();
      box.replaceChildren(el('p', 'blocked', '図を描けませんでした'), el('pre', '', source));
    }
  });
}

/** この HTML を、ワークスペースのアーティファクトに残す（F21） */
function saveLink(messageId: string, index: number): HTMLElement {
  const link = el('a', '', '保存');
  // 画面を読み直さずに移る印。本文の `data-*` は無害化で落ちるので、本文からは付けられない
  link.dataset.navigate = '';
  link.href = `/admin/artifacts/new?message=${encodeURIComponent(messageId)}&n=${index}`;
  link.title = 'アーティファクトに保存';
  return link;
}

function htmlFrame(messageId: string, index: number, source: string): HTMLElement {
  const box = el('div', 'htmlbox');
  const frame = el('iframe', '');
  // `allow-same-origin` を付けない：画面の DOM・Cookie に触れられない
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.title = 'HTML の表示（隔離した枠）';
  frame.loading = 'lazy';
  frame.src = `/admin/messages/${encodeURIComponent(messageId)}/frame/${index}`;
  const code = codeView(source, 'xml');
  code.hidden = true;
  const toggle = el('button', 'toggle', 'ソースを見る');
  toggle.type = 'button';
  toggle.addEventListener('click', () => {
    code.hidden = !code.hidden;
    frame.hidden = !code.hidden;
    toggle.textContent = code.hidden ? 'ソースを見る' : '表示に戻る';
  });
  const bar = el('div', 'boxbar');
  bar.append(
    el('span', '', 'HTML（隔離して実行）'),
    toggle,
    copyButton(() => source),
    saveLink(messageId, index),
  );
  box.append(bar, frame, code);
  return box;
}

/** 本文（文字のまま）を、整形した DOM にする。`messageId` がなければ、HTML はコードとして出す */
export function renderMarkdown(markdown: string, messageId: string | null): DocumentFragment {
  const { tokens, html } = parseMarkdown(markdown);
  renderer.code = (token: Tokens.Code) => {
    const index = html.indexOf(token);
    if (index < 0 || messageId === null) return plainCode(token);
    return plainCode(token).replace('<pre>', `<pre data-frame="${FRAME_MARK}${index}">`);
  };
  const parser = new Parser({ gfm: true, breaks: true, renderer });
  const fragment = sanitize(parser.parse(tokens));

  markMentions(fragment);
  for (const quote of fragment.querySelectorAll('blockquote')) callout(quote);
  for (const table of fragment.querySelectorAll('table')) {
    const wrap = el('div', 'tablewrap');
    table.replaceWith(wrap);
    wrap.append(table);
  }
  for (const pre of fragment.querySelectorAll('pre')) {
    const code = pre.querySelector(':scope > code');
    const source = code?.textContent ?? pre.textContent ?? '';
    const language = /language-([\w-]+)/.exec(code?.className ?? '')?.[1]?.toLowerCase();
    const mark = pre.getAttribute('data-frame');
    pre.removeAttribute('data-frame');
    if (messageId !== null && mark?.startsWith(FRAME_MARK)) {
      pre.replaceWith(htmlFrame(messageId, Number(mark.slice(FRAME_MARK.length)), source));
    } else if (language === 'mermaid') {
      const box = el('div', 'diagram', '図を描いています…');
      pre.replaceWith(box);
      drawMermaid(box, source);
    } else if (language === 'svg') {
      const box = el('div', 'diagram');
      box.append(sanitize(source));
      if (box.querySelector('svg') === null) box.replaceChildren(el('pre', '', source));
      pre.replaceWith(box);
    } else {
      const box = el('div', 'codeblock');
      const bar = el('div', 'boxbar');
      bar.append(
        el('span', '', language ?? 'コード'),
        copyButton(() => source),
      );
      box.append(bar, codeView(source, language));
      pre.replaceWith(box);
    }
  }
  return fragment;
}
