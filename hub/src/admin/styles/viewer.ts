// ファイルを見る画面
export const VIEWER = `.viewed{display:block;max-width:100%}
img.viewed,video.viewed{max-height:75vh;object-fit:contain;border:1px solid var(--rule);border-radius:var(--r);background:var(--paper-2)}
.md-source:not(.md){white-space:pre-wrap;overflow-wrap:anywhere}
.page .codeview{max-height:none;border:1px solid var(--rule);border-radius:var(--r)}
.page .codeblock .codeview,.page .htmlbox .codeview{max-height:28rem;border:0;border-radius:0}
/* 狭い画面で表の行を札にする規則（responsive.ts）は、列の見出しがある CSV には当てない */
.page .csv table{display:table}
.page .csv thead{display:table-header-group}
.page .csv tbody{display:table-row-group}
.page .csv tr{display:table-row;border:0;padding:0}
.page .csv td{display:table-cell;border:1px solid var(--rule);padding:var(--s2);white-space:pre-wrap}
.page .csv td::before{content:none}
`;
