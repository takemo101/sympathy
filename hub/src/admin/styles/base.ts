// 配色・字と、入力欄・ボタンの共通の形
/** 暗い配色の値 */
const DARK = `--paper:oklch(20% .014 265);--paper-2:oklch(17% .014 265);--paper-3:oklch(27% .018 265);
--ink:oklch(92% .008 265);--ink-2:oklch(72% .018 265);--rule:oklch(32% .018 265);
--accent:oklch(74% .12 275);--accent-ink:oklch(18% .03 275);--accent-soft:oklch(29% .05 275);
--ok:oklch(78% .13 155);--warn:oklch(80% .12 75);--bad:oklch(73% .15 27);--bad-soft:oklch(28% .05 27);
--syn-key:oklch(78% .12 300);--syn-str:oklch(79% .11 150);--syn-num:oklch(80% .11 65);--syn-tag:oklch(76% .12 20);--syn-attr:oklch(79% .09 250);
--av0:oklch(75% .11 25);--av1:oklch(78% .1 75);--av2:oklch(76% .11 150);--av3:oklch(76% .09 205);--av4:oklch(75% .11 300);--av5:oklch(75% .12 350)`;

export const BASE = `/* Hallmark · macrostructure: Workbench · genre: modern-minimal · theme: custom (cool paper, indigo accent)
 * pre-emit critique: P4 H4 E4 S4 R5 V4 */
:root{color-scheme:light dark;
--paper:oklch(99% .003 260);--paper-2:oklch(96.5% .006 260);--paper-3:oklch(93.5% .01 260);
--ink:oklch(24% .02 265);--ink-2:oklch(49% .022 265);--rule:oklch(89% .012 262);
--accent:oklch(50% .17 272);--accent-ink:oklch(98% .01 272);--accent-soft:oklch(95% .028 272);
--ok:oklch(50% .12 155);--warn:oklch(53% .12 65);--bad:oklch(52% .18 27);--bad-soft:oklch(96% .025 27);
--syn-key:oklch(48% .17 300);--syn-str:oklch(48% .11 150);--syn-num:oklch(52% .14 55);--syn-tag:oklch(50% .15 20);--syn-attr:oklch(48% .12 250);
--av0:oklch(52% .13 25);--av1:oklch(52% .11 75);--av2:oklch(50% .11 150);--av3:oklch(50% .1 205);--av4:oklch(50% .14 300);--av5:oklch(51% .15 350);
--font:system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;--mono:ui-monospace,"SF Mono",Menlo,monospace;
--s1:.25rem;--s2:.5rem;--s3:.75rem;--s4:1rem;--s5:1.5rem;--s6:2rem;--r:8px}
/* 手動の指定（theme.js が data-theme を付ける）は、システムの設定より優先する */
:root[data-theme="light"]{color-scheme:light}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${DARK}}}
:root[data-theme="dark"]{color-scheme:dark;${DARK}}
*{box-sizing:border-box}
html,body{margin:0;overflow-x:clip}
body{background:var(--paper);color:var(--ink);font:15px/1.65 var(--font)}
[hidden]{display:none!important}
h1,h2{margin:0;overflow-wrap:anywhere;min-width:0;line-height:1.35}
h1{font-size:1.05rem}h2{font-size:.95rem;margin-bottom:var(--s2)}
a{color:var(--accent);text-underline-offset:.18em}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.muted{color:var(--ink-2)}.ok{color:var(--ok)}.off{color:var(--ink-2)}.warn{color:var(--warn)}.bad{color:var(--bad)}
.nowrap{white-space:nowrap}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.page td.keep,.page td[data-label="名前"],.page td[data-label="最終応答"]{white-space:nowrap}
tr[data-href]{cursor:pointer}
tr[data-href]:hover{background:var(--paper-2)}
.panel tr[data-href]:hover td{background:var(--paper-2)}
.modal dd .nowrap{white-space:normal}
.setting{border-top:1px solid var(--rule);margin-top:var(--s4);padding-top:var(--s3)}
.setting h3{margin:0 0 var(--s2);font-size:.875rem}
.setting .button-row{margin-bottom:var(--s3)}
.setting .button-row select{width:auto}
ul.plain{list-style:none;margin:0;padding:0}
ul.plain li{display:flex;flex-wrap:wrap;gap:var(--s2);align-items:center;padding:var(--s1) 0}
.recent li+li{border-top:1px solid var(--rule)}
.recent li p{flex:1 0 100%;margin:0;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}

select{font:inherit;color:inherit;background:var(--paper);border:1px solid var(--rule);border-radius:var(--r);padding:var(--s1) var(--s2);min-height:2rem;min-width:0;width:100%;text-overflow:ellipsis}
select:hover{border-color:var(--ink-2)}
input,textarea{font:inherit;color:inherit;background:var(--paper);border:1px solid var(--rule);border-radius:var(--r);padding:var(--s2) var(--s3);min-width:0;width:100%}
input:hover,textarea:hover{border-color:var(--ink-2)}
/* ボタン：主操作（塗り）は画面とモーダルに 1 つ。ほかは quiet（枠）・ghost（控えめ）・danger */
button,.button{display:inline-flex;align-items:center;justify-content:center;gap:.4rem;min-height:2.25rem;font:inherit;font-size:.875rem;font-weight:600;line-height:1.2;border:1px solid transparent;border-radius:var(--r);padding:0 .875rem;background:var(--accent);color:var(--accent-ink);cursor:pointer;white-space:nowrap;text-decoration:none;transition:background-color .12s,border-color .12s,color .12s,filter .12s}
button:hover,.button:hover{filter:brightness(1.08)}
button:active,.button:active{transform:translateY(1px)}
button:disabled{opacity:.5;cursor:not-allowed}
.icon{width:1.05em;height:1.05em;flex:none}
button.quiet,.button.quiet,button.copy,button.toggle{background:var(--paper);color:var(--ink);border-color:var(--rule);box-shadow:0 1px 2px oklch(15% .02 265 / .06)}
button.ghost,.button.ghost,button.menu,button.close,.button.close{background:transparent;color:var(--ink-2);border-color:transparent;box-shadow:none}
button.quiet:hover,.button.quiet:hover,button.copy:hover,button.toggle:hover,button.ghost:hover,.button.ghost:hover,button.menu:hover,button.close:hover,.button.close:hover{filter:none;background:var(--paper-3);color:var(--ink)}
button.danger{background:var(--bad);color:var(--paper)}
/* 消す操作の入口。実行は、確認のモーダルの danger */
button.remove,.button.remove{color:var(--bad)}
button.remove:hover,.button.remove:hover{background:var(--bad-soft);color:var(--bad);border-color:var(--bad)}
button.sm,.button.sm,button.copy,button.toggle{min-height:1.875rem;font-size:.8rem;padding:0 .625rem}
button.square,.button.square{width:2rem;min-height:2rem;padding:0;flex:none;font-size:1rem}
button.link{background:none;color:var(--accent);min-height:0;padding:0;font-weight:400;font-size:inherit;text-decoration:underline}
button.link:hover{filter:none}
@media (pointer:coarse){button,.button,button.sm,.button.sm{min-height:2.5rem}button.square,.button.square{width:2.5rem}button.link{min-height:0}}
label{display:block;font-weight:600;margin-bottom:var(--s1)}
summary{cursor:pointer;color:var(--accent)}

`;
