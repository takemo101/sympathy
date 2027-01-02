// ファイルを見る画面
export const VIEWER = `.viewed{display:block;max-width:100%}
img.viewed,video.viewed{max-height:75vh;object-fit:contain;border:1px solid var(--rule);border-radius:var(--r);background:var(--paper-2)}
.md-source:not(.md){white-space:pre-wrap;overflow-wrap:anywhere}
.page .codeview{max-height:none;border:1px solid var(--rule);border-radius:var(--r)}
.page .codeblock .codeview,.page .htmlbox .codeview{max-height:28rem;border:0;border-radius:0}
/* 狭い画面で表の行を札にする規則（responsive.ts）は、CSV と Markdown の表（見出しが要る）には当てない */
.page .tablewrap table{display:table}
.page .tablewrap thead{display:table-header-group}
.page .tablewrap tbody{display:table-row-group}
.page .tablewrap tr{display:table-row;border:0;padding:0}
.page .tablewrap td{display:table-cell;border:1px solid var(--rule);padding:var(--s2);white-space:pre-wrap}
.page .tablewrap td::before{content:none}
.embed.page{max-width:none;margin:0;padding:var(--s4) var(--s5)}
.embed.fill{height:100dvh;display:flex;flex-direction:column}
.embed.fill .viewed-frame,.viewed-frame{flex:1;width:100%;min-height:0;border:0}
dialog.viewer{width:min(72rem,calc(100vw - 2rem));height:calc(100dvh - 2rem);overflow:hidden}
dialog.viewer[open]{display:flex;flex-direction:column}
dialog.viewer header h2{margin-right:auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
dialog.viewer iframe{flex:1;width:100%;min-height:0;border:0}
/* 本物の確認の間は、見出しもアプリの部分と同じ暗さで覆い、目印だけをその上に出す */
dialog.viewer header{position:relative}
dialog.viewer.confirming header::after{content:'';position:absolute;inset:0;background:oklch(15% .02 265 / .5);pointer-events:none}
dialog.viewer .confirm-mark{display:none;position:relative;z-index:1;margin:0;padding:.15rem .7rem;border-radius:999px;background:oklch(27% .04 265);color:#fff;font-size:.8rem;font-weight:700;white-space:nowrap}
dialog.viewer.confirming .confirm-mark{display:block}
dialog.viewer::backdrop{background:oklch(15% .02 265 / .5)}
@media (max-width:40rem){dialog.viewer{width:100vw;max-width:100vw;height:100dvh;max-height:100dvh;border:0;border-radius:0}}
`;
