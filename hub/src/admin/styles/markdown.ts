// 整形した本文（Markdown・コード・図）
export const MARKDOWN = `.md{white-space:normal}
.md>:first-child{margin-top:0}.md>:last-child{margin-bottom:0}
.md p,.md ul,.md ol,.md blockquote{margin:var(--s2) 0}
.md h1,.md h2,.md h3,.md h4{margin:var(--s4) 0 var(--s2);line-height:1.4}
.md h1{font-size:1.2rem}.md h2{font-size:1.08rem}.md h3,.md h4{font-size:1rem}
.md ul,.md ol{padding-left:var(--s5)}
.md ul{list-style:disc}.md ol{list-style:decimal}
.md img,.md svg{max-width:100%;height:auto}
.md code{font:.87em var(--mono);background:var(--paper-3);border-radius:4px;padding:.1em .3em}
.md pre code{background:none;padding:0;font-size:inherit}
.md pre{white-space:pre;overflow:auto;max-height:28rem;overflow-wrap:normal}
.md blockquote{border:1px solid var(--rule);border-radius:var(--r);padding:var(--s1) var(--s3);color:var(--ink-2)}
.md hr{border:0;border-top:1px solid var(--rule)}
.tablewrap{overflow-x:auto;margin:var(--s2) 0}
.tablewrap table{width:auto;min-width:min(100%,24rem)}
.tablewrap th,.tablewrap td{border:1px solid var(--rule);overflow-wrap:normal;min-width:5rem}
.tablewrap th{background:var(--paper-2);color:var(--ink)}
.md blockquote.callout{color:var(--ink);background:var(--paper-2)}
.warning{border:1px solid color-mix(in oklab,var(--warn) 40%,transparent);background:color-mix(in oklab,var(--warn) 9%,transparent);border-radius:var(--r);padding:var(--s2) var(--s3);margin:var(--s3) 0;font-size:.875rem}
.warning b{display:block;color:var(--warn)}
fieldset.picks{border:0;margin:0;padding:0;min-width:0}
fieldset.picks legend{font-weight:600;padding:0;margin-bottom:var(--s1)}
.chips{display:flex;flex-wrap:wrap;gap:var(--s1)}
.modal form>label,.modal form>fieldset{margin-top:var(--s3)}
.callout-title{font-weight:700;font-size:.8rem;color:var(--accent)}
.callout-tip .callout-title{color:var(--ok)}
.callout-warning .callout-title{color:var(--warn)}
.callout-caution .callout-title{color:var(--bad)}
.codebox{position:relative}
.codebox>pre{padding-right:5.5rem}
.codebox>.copy{position:absolute;top:var(--s2);right:var(--s2);background:var(--paper)}
.codeblock{margin:var(--s2) 0;border:1px solid var(--rule);border-radius:var(--r);overflow:hidden}
.codeview{display:grid;grid-template-columns:auto minmax(max-content,1fr);align-content:start;max-height:28rem;overflow:auto;background:var(--paper-2);font:13px/1.6 var(--mono);tab-size:2}
.codeview pre,.md .codeview pre{margin:0;border:0;border-radius:0;background:none;padding:var(--s2) var(--s3);font:inherit;white-space:pre;overflow:visible;overflow-wrap:normal;max-height:none;color:var(--ink)}
.codeview .gutter,.md .codeview .gutter{position:sticky;left:0;z-index:1;background:var(--paper-3);color:var(--ink-2);text-align:right;user-select:none;min-width:2.5rem;padding-left:var(--s2);padding-right:var(--s2)}
.codeview code{font:inherit}
.hljs-comment,.hljs-quote,.hljs-meta{color:var(--ink-2)}
.hljs-keyword,.hljs-selector-tag,.hljs-built_in,.hljs-literal{color:var(--syn-key)}
.hljs-string,.hljs-regexp,.hljs-addition{color:var(--syn-str)}
.hljs-number,.hljs-symbol,.hljs-variable,.hljs-template-variable{color:var(--syn-num)}
.hljs-name,.hljs-tag,.hljs-deletion{color:var(--syn-tag)}
.hljs-attr,.hljs-attribute,.hljs-title,.hljs-section,.hljs-selector-class,.hljs-selector-id,.hljs-type,.hljs-property{color:var(--syn-attr)}
.mention{background:var(--accent-soft);color:var(--accent);border-radius:4px;padding:0 .2em;font-weight:600}
.diagram{margin:var(--s2) 0;overflow-x:auto}
.diagram>svg{display:block;margin:0 auto}
.htmlbox{margin:var(--s2) 0;border:1px solid var(--rule);border-radius:var(--r);overflow:hidden}
.boxbar{display:flex;gap:var(--s2);align-items:center;flex-wrap:wrap;padding:var(--s1) var(--s2);border-bottom:1px solid var(--rule);font-size:.78rem;color:var(--ink-2)}
.boxbar span{margin-right:auto}
.htmlbox iframe{display:block;width:100%;height:16rem;border:0;background:white}
.htmlbox>.codeview{max-height:28rem}
.blocked{color:var(--warn);font-size:.85rem}

`;
