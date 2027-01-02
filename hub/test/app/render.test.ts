// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../../src/app/components/chat/render.ts';

function render(markdown: string): HTMLElement {
  const target = document.createElement('div');
  target.append(renderMarkdown(markdown, 'msg-1'));
  return target;
}

/** 本文から、実行・外部への読み込み・画面の操作につながるものを取り出す */
function hazards(root: HTMLElement): string[] {
  const found: string[] = [];
  for (const node of root.querySelectorAll('*')) {
    const tag = node.tagName.toLowerCase();
    if (['script', 'style', 'iframe', 'form', 'object', 'embed', 'meta', 'base', 'link', 'input'].includes(tag)) {
      found.push(tag);
    }
    for (const { name, value } of node.attributes) {
      if (name.startsWith('on') || name === 'style' || name.startsWith('popover')) found.push(`${tag}[${name}]`);
      if (/^\s*javascript:/i.test(value)) found.push(`${tag}[${name}=javascript:]`);
      if (/^(src|href|xlink:href)$/.test(name) && /^(https?:)?\/\//i.test(value) && tag !== 'a') {
        found.push(`${tag}[${name}=external]`);
      }
    }
  }
  return found;
}

describe('本文の無害化', () => {
  it.each([
    ['script', '<script>alert(1)</script>'],
    ['イベント属性', '<img src=x onerror=alert(1)><div onclick="alert(1)">x</div>'],
    ['javascript: のリンク', '[a](javascript:alert(1)) <a href="JavaScript:alert(1)">b</a>'],
    ['外部の画像', '![a](https://example.com/a.png) <img src="//example.com/b.png">'],
    [
      'フォームと style',
      '<form action="/admin/logout"><input></form><style>*{}</style><p style="position:fixed">x</p>',
    ],
    ['画面の部品を操る属性', '<div popover id="side">x</div>'],
    [
      'インラインの SVG',
      '<svg onload="alert(1)"><script>alert(1)</script><image href="https://example.com/i.png"/><a href="javascript:alert(1)"><circle r="1"/></a></svg>',
    ],
    [
      'svg のフェンス',
      '```svg\n<svg viewBox="0 0 1 1" onload="alert(1)"><foreignObject><img src=x onerror=alert(1)></foreignObject><image xlink:href="//example.com/i.png"/></svg>\n```',
    ],
  ])('%s を残さない', (_name, markdown) => {
    expect(hazards(render(markdown))).toEqual([]);
  });

  it('外部へのリンクは新しいタブで参照元を渡さず、管理画面への相対リンクは外す', () => {
    const [outside, inside] = render('[a](https://example.com) [b](/admin/logout)').querySelectorAll('a');
    expect([outside?.target, outside?.rel]).toEqual(['_blank', 'noopener noreferrer']);
    expect(inside?.hasAttribute('href')).toBe(false);
  });

  it('本文の class で画面の部品をまねられない', () => {
    const root = render('<div class="compose msg mine">偽</div>');
    expect(root.querySelector('.compose, .msg')).toBeNull();
    expect(render('<div id="compose">偽</div>').querySelector('[id]')).toBeNull();
  });
});

describe('本文の表示', () => {
  it('html のフェンスだけを隔離した枠にし、番号はハブと同じ順にする', () => {
    const root = render(
      '```html\n<p>a</p>\n```\n\n<pre data-frame="0_5"><code class="language-html">偽</code></pre>\n\n> ```html\n> <p>b</p>\n> ```',
    );
    const frames = [...root.querySelectorAll('iframe')];
    expect(frames.map((f) => [f.getAttribute('sandbox'), f.getAttribute('src')])).toEqual([
      ['allow-scripts', '/admin/messages/msg-1/frame/0'],
      ['allow-scripts', '/admin/messages/msg-1/frame/1'],
    ]);
  });

  it('注意書き・表・タスクリストを整形する', () => {
    const root = render('> [!WARNING]\n> 本番では使わない\n\n| a |\n|---|\n| 1 |\n\n- [x] 済み');
    expect(root.querySelector('.callout-warning')?.textContent).toContain('本番では使わない');
    expect(root.querySelector('.callout-warning')?.textContent).not.toContain('[!WARNING]');
    expect(root.querySelector('table td')?.textContent).toBe('1');
    expect(root.querySelector('li')?.textContent).toContain('☑');
  });
});

describe('コードとメンション', () => {
  it('行番号と色分けを付け、コードの中身は変えず、実行もしない', () => {
    const source = '<script>alert(1)</script>\n<p class="a">x</p>';
    const root = render(`\`\`\`xml\n${source}\n\`\`\``);
    expect(root.querySelector('.codeview .gutter')?.textContent).toBe('1\n2');
    expect(root.querySelector('.codeview code')?.textContent).toBe(source);
    expect(root.querySelector('.codeview code .hljs-tag')).not.toBeNull();
    expect(hazards(root)).toEqual([]);
  });

  it('知らない言語も、そのまま出す', () => {
    const root = render('```nope\n<b>x</b>\n```');
    expect(root.querySelector('.codeview code')?.innerHTML).toBe('&lt;b&gt;x&lt;/b&gt;');
  });

  it('本文のメンションに印を付け、コードとリンクの中は変えない', () => {
    const root = render('@mac/web に依頼。`@mac/api` と [@mac/x](https://example.com)');
    expect([...root.querySelectorAll('.mention')].map((n) => n.textContent)).toEqual(['@mac/web']);
  });
});

describe('枠と配色', () => {
  it('本文の HTML の枠は、ハブの口の「保存」を持ち、発言でなければコードのまま出す', () => {
    const framed = render('```html\n<p>a</p>\n```');
    expect(framed.querySelector('a[data-navigate]')?.getAttribute('href')).toBe(
      '/admin/artifacts/new?message=msg-1&n=0',
    );
    const plain = document.createElement('div');
    plain.append(renderMarkdown('```html\n<p>a</p>\n```', null));
    expect(plain.querySelector('iframe, a')).toBeNull();
    expect(plain.querySelector('.codeview code')?.textContent).toBe('<p>a</p>');
  });

  it('枠の高さは、その枠が知らせた数だけを、範囲内で使う', () => {
    const root = render('```html\n<p>a</p>\n```');
    document.body.replaceChildren(root);
    const frame = root.querySelector('iframe') as HTMLIFrameElement;
    const tell = (source: MessageEventSource | null, height: unknown) =>
      dispatchEvent(new MessageEvent('message', { source, data: { sympathyHeight: height } }));
    tell(window, 300);
    expect(frame.style.height).toBe('');
    tell(frame.contentWindow, 10_000);
    expect(frame.style.height).toBe('640px');
    tell(frame.contentWindow, 'calc(1px)');
    expect(frame.style.height).toBe('640px');
  });
});
