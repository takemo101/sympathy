/** 暗い配色の値 */
const DARK = `--paper:oklch(20% .014 265);--paper-2:oklch(17% .014 265);--paper-3:oklch(27% .018 265);
--ink:oklch(92% .008 265);--ink-2:oklch(72% .018 265);--rule:oklch(32% .018 265);
--accent:oklch(74% .12 275);--accent-ink:oklch(18% .03 275);--accent-soft:oklch(29% .05 275);
--ok:oklch(78% .13 155);--warn:oklch(80% .12 75);--bad:oklch(73% .15 27);--bad-soft:oklch(28% .05 27);
--syn-key:oklch(78% .12 300);--syn-str:oklch(79% .11 150);--syn-num:oklch(80% .11 65);--syn-tag:oklch(76% .12 20);--syn-attr:oklch(79% .09 250);
--av0:oklch(75% .11 25);--av1:oklch(78% .1 75);--av2:oklch(76% .11 150);--av3:oklch(76% .09 205);--av4:oklch(75% .11 300);--av5:oklch(75% .12 350)`;

/** 管理画面の全部の見た目。外部の読み込みはしない（書体も OS のもの） */
export const STYLE = `/* Hallmark · macrostructure: Workbench · genre: modern-minimal · theme: custom (cool paper, indigo accent)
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

.app{position:relative;display:grid;grid-template-columns:auto minmax(0,1fr);grid-template-rows:minmax(0,1fr);height:100vh;height:100dvh}
.app.has-detail{grid-template-columns:auto minmax(0,1fr) auto}
.resizer{position:fixed;top:0;bottom:0;width:8px;z-index:5;cursor:col-resize;touch-action:none}
.resizer:hover,.resizer:focus-visible{background:var(--accent);opacity:.5}
.resize-side{left:calc(var(--panel) - 4px)}
.resize-detail{right:calc(var(--panel) - 4px)}
.app.resizing{cursor:col-resize;user-select:none}
.app.resizing iframe{pointer-events:none}
.side{--panel:min(var(--side,17rem),92vw)}
.detail{--panel:min(var(--detail,20rem),92vw)}
.side,.detail{position:fixed;top:0;bottom:0;width:var(--panel);height:100%;max-height:none;margin:0;border:0;background:var(--paper-2);color:inherit}
.side{left:0;right:auto;border-right:1px solid var(--rule);box-shadow:8px 0 24px oklch(15% .02 265 / .18)}
.detail{left:auto;right:0;border-left:1px solid var(--rule);box-shadow:-8px 0 24px oklch(15% .02 265 / .18);padding:0 var(--s4) var(--s5);overflow-y:auto;font-size:.85rem}
.side.slide:popover-open{animation:peek-left .18s ease-out}
.detail.slide:popover-open{animation:peek-right .18s ease-out}
@keyframes peek-left{from{translate:-100% 0}}
@keyframes peek-right{from{translate:100% 0}}
@media (prefers-reduced-motion:reduce){.side.slide:popover-open,.detail.slide:popover-open{animation:none}}
.peek-close{display:flex;flex:none;margin:var(--s2) var(--s2) calc(-1 * var(--s3)) auto}
.detail>.peek-close{margin-right:calc(-1 * var(--s2))}
.detail-toggle{position:relative}
.detail-toggle .dot{position:absolute;top:.25rem;right:.25rem}
.detail section{padding:var(--s4) 0;border-bottom:1px solid var(--rule)}
.detail section:last-child{border-bottom:0}
.detail h2{margin:0 0 var(--s2);font-size:.75rem;font-weight:600;color:var(--ink-2)}
.detail p{margin:var(--s2) 0 0}
.detail .members{flex-direction:column;margin-bottom:var(--s3)}
.detail h3{margin:var(--s3) 0 var(--s1);font-size:.75rem;font-weight:600;color:var(--ink-2)}
.detail h2+h3{margin-top:0}
.shared-list{list-style:none;margin:0 0 var(--s2);padding:0}
.shared-list li{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;column-gap:var(--s2);padding:var(--s1) 0}
.shared-list li.muted{display:block}
.shared-list a,.shared-list small{grid-column:1;justify-self:start}
.shared-list button{grid-column:2;grid-row:1/span 2}
.session-files{list-style:none;margin:0 0 var(--s2);padding:0}
.session-files li{display:flex;flex-direction:column;padding:var(--s1) 0;overflow-wrap:anywhere}
.session-files img{width:100%;max-height:8rem;object-fit:cover;border-radius:6px;margin-bottom:2px}
.detail .actions{display:flex;flex-wrap:wrap;gap:var(--s2)}
fieldset.pick-model{border:0;margin:0 0 var(--s3);padding:0;min-width:0}
fieldset.pick-model legend{font-weight:600;padding:0;margin-bottom:var(--s1);overflow-wrap:anywhere}
.chooses{display:grid;gap:var(--s2)}
.choose{display:grid;grid-template-columns:5.5rem minmax(0,1fr);gap:var(--s2);align-items:center;margin:0;font-weight:400;font-size:.8rem}
.choose>span{color:var(--ink-2)}
fieldset.rule{display:flex;flex-direction:column;gap:var(--s2);border:1px solid var(--rule);border-radius:var(--r);margin:var(--s3) 0 0;padding:var(--s2) var(--s3) var(--s3);min-width:0}
fieldset.rule legend{font-weight:600;padding:0 var(--s1)}
.modal textarea{width:100%;resize:vertical}
.members .role{flex-basis:100%;color:var(--ink-2);white-space:pre-line}
.detail .instructions{white-space:pre-line;overflow-wrap:anywhere}
button.switch{display:inline-flex;gap:var(--s2);align-items:center;background:transparent;border-color:transparent;color:var(--ink);padding:0;min-height:2rem}
button.switch span{position:relative;width:2.4rem;height:1.35rem;border-radius:99px;background:var(--rule)}
button.switch span::after{content:"";position:absolute;top:2px;left:2px;width:calc(1.35rem - 4px);height:calc(1.35rem - 4px);border-radius:50%;background:var(--paper)}
button.switch[aria-checked="true"] span{background:var(--warn)}
button.switch[aria-checked="true"] span::after{left:calc(100% - 1.35rem + 2px)}
.side{display:flex;flex-direction:column;padding:0;overflow:hidden;font-size:.9rem}
.brand{font-weight:700;letter-spacing:-.01em;font-size:1.05rem;color:var(--ink);text-decoration:none;padding:var(--s3) var(--s4)}
.side-scroll{flex:1;min-height:0;overflow-y:auto;padding:0 var(--s2) var(--s4)}
.side h2{font-size:.75rem;font-weight:600;color:var(--ink-2);margin:var(--s4) var(--s2) var(--s1)}
.side h2 a{color:inherit;text-decoration:none}
.side ul{list-style:none;margin:0;padding:0}
.side li a{display:flex;gap:var(--s2);align-items:center;padding:var(--s1) var(--s2);border-radius:6px;color:var(--ink);text-decoration:none;overflow-wrap:anywhere}
.side a:hover{background:var(--paper-3)}
.side a[aria-current]{background:var(--accent-soft);color:var(--ink);font-weight:600}
.tree .workspace{font-weight:600}
.tree ul{margin:0 0 var(--s2) var(--s3);padding-left:var(--s1);border-left:1px solid var(--rule)}
.side .new{justify-content:flex-start;margin:var(--s2) 0 0;width:100%}
.side .add{justify-content:flex-start;width:100%;font-weight:400;padding:0 var(--s2)}
.modal{position:fixed;inset:0;margin:auto;width:min(30rem,calc(100vw - 2rem));height:fit-content;max-height:calc(100dvh - 2rem);overflow:auto;padding:0;border:1px solid var(--rule);border-radius:calc(var(--r) * 1.5);background:var(--paper);color:var(--ink);box-shadow:0 16px 48px oklch(15% .02 265 / .3);text-align:left;font-size:.95rem;white-space:normal}
.modal::backdrop{background:oklch(15% .02 265 / .5)}
.modal[open]:not([popover]){z-index:20;box-shadow:0 0 0 100vmax oklch(15% .02 265 / .5)}
.modal>header{display:flex;gap:var(--s3);align-items:center;justify-content:space-between;padding:var(--s3) var(--s4);border-bottom:1px solid var(--rule)}
.modal>header h2{margin:0;font-size:1rem;color:var(--ink)}
.modal-body{padding:var(--s4)}
.modal-body>p:first-child,.modal-body form>p:first-child{margin-top:0}
.modal-actions{display:flex;gap:var(--s3);align-items:center;justify-content:flex-end;flex-wrap:wrap;margin-top:var(--s4)}
.choices{max-height:45dvh;overflow-y:auto}
.machines .name{flex:1;min-width:0}
.machines small{color:var(--ink-2)}
.theme{display:flex;gap:2px;width:100%;min-width:0;border:0;margin:0 0 var(--s2);padding:2px;border-radius:var(--r);background:var(--paper-3)}
.theme button{flex:1;min-height:1.75rem;padding:0 var(--s1);gap:var(--s1);font-size:.75rem;font-weight:400;background:transparent;border-color:transparent;color:var(--ink-2);box-shadow:none}
.theme button:hover{background:var(--paper-2);filter:none}
.theme button[aria-pressed="true"]{background:var(--paper);color:var(--ink);font-weight:600;border-color:var(--rule)}
.side-foot{display:flex;flex-wrap:wrap;gap:0;align-items:center;border-top:1px solid var(--rule);padding:var(--s2)}
.side-foot a{white-space:nowrap;padding:var(--s1);font-size:.8125rem;border-radius:6px;color:var(--ink);text-decoration:none}
.side-foot form{margin-left:auto}
.side-foot .who{display:flex;gap:var(--s2);align-items:center;justify-content:space-between;width:100%;margin:0;font-size:.8rem;color:var(--ink-2)}
.side-foot .who span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 var(--s2)}
.side-foot .who a{color:var(--ink-2)}

.main{display:flex;flex-direction:column;min-width:0;min-height:0}
.bar{display:flex;gap:var(--s3);align-items:center;flex-wrap:wrap;min-height:3.25rem;padding:var(--s2) var(--s5);border-bottom:1px solid var(--rule)}
.bar>a{font-size:.85rem}
.bar>.detail-toggle{margin-left:0}
.scroll{flex:1;min-height:0;overflow-y:auto}
.page{max-width:64rem;padding:var(--s5)}
.page section{margin-bottom:var(--s6)}
.standalone{max-width:24rem;margin:0 auto;padding:12vh var(--s4) var(--s6)}
.standalone .brand{padding:0;margin:0 0 var(--s5);color:var(--ink-2)}
.standalone h1{font-size:1.35rem;margin-bottom:var(--s4)}
.stack{display:grid;gap:var(--s3)}
.inline{display:flex;gap:var(--s2);max-width:28rem}
.actions{display:flex;gap:var(--s4);align-items:center;flex-wrap:wrap}
/* 見出しと、その節の操作 */
.section-head{display:flex;flex-wrap:wrap;gap:var(--s2) var(--s3);align-items:center;justify-content:space-between;margin-bottom:var(--s3)}
.section-head h2{margin:0}
.count{display:inline-block;min-width:1.5em;margin-left:var(--s2);border-radius:99px;background:var(--paper-3);color:var(--ink-2);font-size:.75rem;font-weight:600;text-align:center;padding:0 var(--s2)}
.button-row{display:flex;flex-wrap:wrap;gap:var(--s2);align-items:center}
/* 表の箱（data-table.tsx）。列の多い表は、切らずに横へ流す */
.panel{border:1px solid var(--rule);border-radius:calc(var(--r) * 1.25);overflow-x:auto;background:var(--paper)}
.panel>p{margin:0;padding:var(--s4);color:var(--ink-2)}
.panel th{background:var(--paper-2)}
.panel th,.panel td{padding:var(--s2) var(--s3);vertical-align:middle}
.panel tbody tr:last-child td{border-bottom:0}
.panel .button-row{flex-wrap:nowrap;justify-content:flex-end}
.file-name{display:inline-flex;align-items:center;gap:var(--s2);overflow-wrap:anywhere}
.file-name i{color:var(--accent);font-style:normal;font-weight:700;width:1em;text-align:center}
.file-name svg{width:1em;height:1em;flex:none;color:var(--ink-2)}
.section-head p{margin:var(--s1) 0 0;font-size:.85rem}
/* 行の全体を押せる一覧 */
.cards{list-style:none;margin:0;padding:0;border:1px solid var(--rule);border-radius:calc(var(--r) * 1.25);overflow:hidden;background:var(--paper)}
.cards>li+li{border-top:1px solid var(--rule)}
.cards a{display:flex;gap:var(--s3);align-items:center;padding:var(--s3) var(--s4);color:var(--ink);text-decoration:none;overflow-wrap:anywhere}
.cards a:hover{background:var(--paper-2)}
.cards a>.title{flex:1;min-width:0;font-weight:600}
.cards a>.icon{color:var(--ink-2)}
.page .members{flex-direction:column;gap:0;border:1px solid var(--rule);border-radius:calc(var(--r) * 1.25);overflow:hidden}
.page .members li{padding:var(--s3) var(--s4)}
.page .members li+li{border-top:1px solid var(--rule)}
.narrow{max-width:40rem}
.fill{flex:1;min-height:0;display:flex;flex-direction:column}
.artifact-bar{display:flex;flex-wrap:wrap;gap:var(--s2);align-items:center;border-bottom:1px solid var(--rule);padding:var(--s2) var(--s4)}
.artifact-bar form{display:flex;gap:var(--s2);align-items:center;min-width:0}
.artifact-bar form[method=get]{margin-right:auto}
.artifact-bar select{width:auto;max-width:100%}
[data-confirm][aria-disabled=true]{opacity:.45;cursor:default}
.link-target{white-space:pre-wrap;overflow-wrap:anywhere;max-height:12rem;overflow:auto}
.blocked-notice{display:flex;flex-wrap:wrap;gap:var(--s2) var(--s4);align-items:center;justify-content:space-between;background:color-mix(in oklab,var(--warn) 14%,transparent);border-bottom:1px solid color-mix(in oklab,var(--warn) 45%,transparent);padding:var(--s3) var(--s4)}
.blocked-notice[hidden]{display:none}
.blocked-notice p{margin:0;min-width:0;overflow-wrap:anywhere}
.blocked-notice b{color:var(--warn);margin-right:var(--s2)}
.artifact{flex:1;min-height:0}
.artifact iframe{display:block;width:100%;height:100%;border:0;background:#fff}
.alert{color:var(--bad);background:var(--bad-soft);border-radius:var(--r);padding:var(--s2) var(--s3);margin:0 0 var(--s3)}
.check{display:flex;gap:var(--s2);align-items:center;font-weight:400;padding:var(--s1) 0;margin:0;overflow-wrap:anywhere}
.check input{width:auto}
.check+button{margin-top:var(--s2)}

table{width:100%;border-collapse:collapse;font-size:.9rem}
th,td{text-align:left;padding:var(--s2);border-bottom:1px solid var(--rule);vertical-align:top;overflow-wrap:anywhere}
th{font-size:.75rem;color:var(--ink-2);font-weight:600;white-space:nowrap}
.badge{display:inline-block;border:1px solid currentColor;border-radius:99px;padding:0 var(--s2);font-size:.72rem;line-height:1.5;white-space:nowrap}
.counts{display:flex;gap:var(--s6);flex-wrap:wrap}
.counts b{display:block;font-size:1.4rem;font-variant-numeric:tabular-nums}
dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:var(--s1) var(--s4);margin:0}
dt{color:var(--ink-2)}dd{margin:0;overflow-wrap:anywhere}
pre{background:var(--paper-2);border:1px solid var(--rule);border-radius:var(--r);padding:var(--s3);margin:var(--s2) 0;white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.55 var(--mono)}
.secret{user-select:all}

.members{display:flex;flex-wrap:wrap;gap:var(--s1) var(--s4);list-style:none;margin:0;padding:0;min-width:0}
.members li{display:flex;gap:var(--s1) var(--s2);align-items:center;flex-wrap:wrap;min-width:0}
.address{overflow-wrap:anywhere}
.members .error{flex-basis:100%}
.dot{width:.5rem;height:.5rem;border-radius:50%;background:currentColor;flex:none}

.chat-log{background:var(--paper-2)}
.timeline{list-style:none;margin:0;padding:var(--s4) var(--s5) var(--s4);display:flex;flex-direction:column;gap:var(--s4)}
.day{display:flex;gap:var(--s3);align-items:center;color:var(--ink-2);font-size:.75rem;font-weight:600}
.day::before,.day::after{content:"";flex:1;border-top:1px solid var(--rule)}
.msg{display:grid;grid-template-columns:2rem minmax(0,1fr);gap:var(--s3)}
.avatar{display:grid;place-items:center;width:2rem;height:2rem;border-radius:var(--r);font-weight:700;font-size:.85rem;color:var(--paper)}
.owner{background:var(--accent);color:var(--accent-ink)}
.hue0{background:var(--av0)}.hue1{background:var(--av1)}.hue2{background:var(--av2)}.hue3{background:var(--av3)}.hue4{background:var(--av4)}.hue5{background:var(--av5)}
.content{min-width:0;max-width:52rem}
/* 隠した名前（.sr-only）の位置の基準。ないと、ページ全体が下に伸びる */
.meta{position:relative;display:flex;flex-wrap:wrap;gap:0 var(--s2);align-items:center;font-size:.78rem;color:var(--ink-2);overflow-wrap:anywhere}
.meta b{color:var(--ink);font-size:.86rem}
summary.meta::before{content:"▸";color:var(--ink-2)}
details[open]>summary.meta::before{content:"▾"}
summary.meta{list-style:none}
.excerpt{flex-basis:100%;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ink-2)}
details[open]>summary .excerpt{display:none}
summary.meta::-webkit-details-marker{display:none}
.between{padding-left:2.75rem}
.between .avatar{width:1.5rem;height:1.5rem;justify-self:end;font-size:.72rem}
.between .body{color:var(--ink-2)}
.body{white-space:pre-wrap;overflow-wrap:anywhere;margin-top:var(--s1);background:var(--paper);border:1px solid var(--rule);border-radius:4px var(--r) var(--r) var(--r);padding:var(--s2) var(--s4)}
.msg.mine{display:flex;justify-content:flex-end}
.mine .content{display:flex;flex-direction:column;align-items:flex-end;max-width:min(85%,44rem)}
.mine .meta{justify-content:flex-end}
.mine .body{background:var(--accent-soft);border-color:transparent;border-radius:var(--r) var(--r) 4px var(--r);padding:var(--s2) var(--s3)}
.mine .files{justify-content:flex-end}
.mine .files.media li{align-items:flex-end}
.failed .body{background:var(--bad-soft);color:var(--ink);border-color:color-mix(in oklab,var(--bad) 40%,transparent)}
.hint{color:var(--ink-2);padding:var(--s4) 0}
.pending{list-style:none;margin:0;padding:0 var(--s5) var(--s3)}
/* 会話の下端に浮かせる。場所を取らない */
.jump-anchor{position:relative;height:0;z-index:3}
.jump{position:absolute;bottom:var(--s3);left:50%;translate:-50% 0;border-radius:99px;box-shadow:0 6px 20px oklch(15% .02 265 / .25);white-space:nowrap}
.pending li{display:grid;grid-template-columns:2rem minmax(0,1fr) auto;gap:var(--s3);align-items:center;padding:var(--s2) 0}
.pending .doing{display:flex;flex-wrap:wrap;gap:0 var(--s2);align-items:baseline;font-size:.85rem;color:var(--ink-2)}
.pending .doing b{color:var(--ink)}
.pending .doing time{font-variant-numeric:tabular-nums}
.pending li:not(.running) .avatar{opacity:.45}
.pending form{margin:0}
.dots{display:inline-flex;gap:3px;align-self:center}
.dots i{width:5px;height:5px;border-radius:50%;background:currentColor;animation:dot 1.2s ease-in-out infinite}
.dots i:nth-child(2){animation-delay:.2s}
.dots i:nth-child(3){animation-delay:.4s}
@keyframes dot{0%,60%,100%{opacity:.25}30%{opacity:1}}
@media (prefers-reduced-motion:reduce){.dots i{animation:none}}
.modal-actions .remove{margin-right:auto}
.effects{margin:var(--s3) 0;padding-left:1.2em}
.choices .check small{display:block}

.md{white-space:normal}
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

.compose{position:relative;border-top:1px solid var(--rule);background:var(--paper-2);padding:var(--s3) var(--s5)}
.compose p{margin:0 0 var(--s2)}
.compose .box{border:1px solid var(--rule);border-radius:calc(var(--r) * 1.5);background:var(--paper)}
.compose .box:focus-within{border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
.compose.dropping .box{border:2px dashed var(--accent);background:var(--accent-soft)}
.to{display:flex;flex-wrap:wrap;gap:var(--s2);align-items:center;border:0;border-bottom:1px solid var(--rule);margin:0;padding:var(--s2) var(--s3);max-height:6rem;overflow-y:auto;min-width:0}
.to legend{float:left;font-weight:600;font-size:.78rem;color:var(--ink-2);margin-right:var(--s1);padding:0}
.to label{position:relative;margin:0;font-weight:400;font-size:.8rem;min-width:0}
.to input{position:absolute;opacity:0;width:1px;height:1px}
.to span{display:flex;gap:var(--s2);align-items:center;border:1px dashed var(--rule);color:var(--ink-2);border-radius:99px;padding:.1rem var(--s3);cursor:pointer;overflow-wrap:anywhere}
.to span:hover{border-color:var(--accent)}
.to input:checked+span{background:var(--accent-soft);border:1px solid var(--accent);color:var(--ink);font-weight:600}
.to input:checked+span::after{content:"✓";color:var(--accent)}
.to input:focus-visible+span{outline:2px solid var(--accent);outline-offset:2px}
.state-online{color:var(--ok)}.state-busy,.state-stale{color:var(--warn)}.state-offline,.state-unregistered{color:var(--ink-2)}
.compose textarea{display:block;border:0;background:none;resize:none;field-sizing:content;min-height:3.6rem;max-height:35vh;padding:var(--s2) var(--s3)}
.compose textarea:focus-visible{outline:0}
.tools{display:flex;gap:var(--s2);align-items:center;padding:var(--s1) var(--s2) var(--s2)}
.tools button[type="submit"]{padding:0 var(--s4)}
.tools .later{flex:none;font-size:.8125rem;white-space:nowrap;padding:0 var(--s2);cursor:pointer}
.keys{margin-left:auto;color:var(--ink-2);font-size:.75rem;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pick{position:relative;display:inline-flex;align-items:center;gap:.4rem;min-height:1.875rem;margin:0;font-size:.8rem;font-weight:600;color:var(--ink-2);border-radius:var(--r);padding:0 .625rem;cursor:pointer;white-space:nowrap}
.pick:hover{background:var(--paper-3);color:var(--ink)}
.pick input{position:absolute;opacity:0;width:1px;height:1px;padding:0}
.pick:focus-within{outline:2px solid var(--accent);outline-offset:2px}
.picked{display:flex;flex-wrap:wrap;gap:var(--s2);list-style:none;margin:0;padding:0 var(--s3);font-size:.82rem;max-height:9rem;overflow-y:auto}
.picked:not(:empty){padding-bottom:var(--s1)}
.compose .recipients-note,.compose .note{margin:var(--s2) 0 0;color:var(--warn);font-size:.8rem}
.compose .recipients-note.quiet{color:var(--ink-2)}
.mentions{position:absolute;left:var(--s5);right:var(--s5);bottom:calc(100% - var(--s2));z-index:5;max-width:34rem;max-height:16rem;overflow-y:auto;margin:0;padding:var(--s1);background:var(--paper);border:1px solid var(--rule);border-radius:var(--r);box-shadow:0 8px 24px oklch(15% .02 265 / .18)}
.mentions>div{display:grid;grid-template-columns:auto auto auto minmax(0,1fr);gap:var(--s2);align-items:center;padding:var(--s2);border-radius:6px;cursor:pointer;font-size:.84rem}
.mentions>div[aria-selected="true"],.mentions>div:hover{background:var(--accent-soft)}
.mentions small{color:var(--ink-2);white-space:nowrap}
.mentions .role{color:var(--ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mentions b{min-width:0;overflow-wrap:anywhere}
.picked li.ref{border-color:var(--accent);background:var(--accent-soft)}
.picked li.ref i{color:var(--accent);font-style:normal;font-weight:700}
.picked li.ref small{white-space:nowrap}
.picked li.over{border-color:var(--warn);color:var(--warn)}
.rcpt{display:inline-flex;gap:var(--s1);align-items:center}
.bar .rename{margin-left:calc(-1 * var(--s2))}
.ident{font-size:.75rem;overflow-wrap:anywhere}
.ident code{font-family:var(--mono);user-select:all}
.tabs{display:flex;gap:2px;margin-left:auto;padding:2px;background:var(--paper-3);border-radius:var(--r);flex:none}
.tabs a{padding:.15rem var(--s3);border-radius:6px;font-size:.8rem;color:var(--ink-2);text-decoration:none;white-space:nowrap}
.tabs a[aria-current]{background:var(--paper);color:var(--ink);font-weight:600}
.scopes{display:flex;flex-direction:column;gap:var(--s2);margin-bottom:var(--s4)}
.scopes nav{display:flex;flex-wrap:wrap;gap:var(--s2)}
.scopes a{border:1px solid var(--rule);border-radius:99px;padding:.1rem var(--s3);font-size:.82rem;color:var(--ink-2);text-decoration:none;overflow-wrap:anywhere}
.scopes a[aria-current]{background:var(--accent-soft);border-color:var(--accent);color:var(--ink);font-weight:600}
.picked li{display:flex;gap:var(--s2);align-items:center;min-width:0;max-width:100%;border:1px solid var(--rule);background:var(--paper);border-radius:99px;padding:var(--s1) var(--s3);overflow-wrap:anywhere}
.picked label{display:flex;gap:var(--s2);align-items:center;min-width:0;margin:0;font-weight:400}
.picked input{width:auto}
.picked button{min-height:0;margin:0 calc(-1 * var(--s2)) 0 0;padding:0 var(--s2);font-size:1.05rem;line-height:1.2}

.files{display:flex;flex-wrap:wrap;gap:var(--s2);list-style:none;margin:var(--s2) 0 0;padding:0;font-size:.82rem}
.files li{min-width:0;max-width:min(100%,24rem)}
.files.media{gap:var(--s3)}
.files.media li{display:flex;flex-direction:column;align-items:flex-start;gap:var(--s1)}
.files .chip{display:inline-flex;align-items:center;gap:var(--s2);max-width:100%;border:1px solid var(--rule);border-radius:99px;padding:var(--s1) var(--s3);background:var(--paper);color:inherit;text-decoration:none}
.files .chip span{overflow-wrap:anywhere}
.files .chip small{color:var(--ink-2);white-space:nowrap}
.files .chip svg{width:1em;height:1em;flex:none;color:var(--ink-2)}
.files .chip i{color:var(--accent);font-style:normal;font-weight:700}
.files .chip.ref{border-color:var(--accent);background:var(--accent-soft)}
.files a.chip:hover{border-color:var(--accent);text-decoration:underline}
.files .chip.gone{border-style:dashed;color:var(--ink-2)}
.files img,.files video{display:block;max-width:100%;max-height:18rem;width:auto;min-width:6rem;min-height:4rem;object-fit:contain;border:1px solid var(--rule);border-radius:var(--r);background:var(--paper-2)}
.files video{width:24rem}
.files audio{width:20rem;max-width:100%}
meter{width:min(100%,28rem)}

/* 左右のパネル：広い画面では常設の列、狭い画面ではサイドピーク */
@media (min-width:75rem){
  .side,.detail{position:static;inset:auto;height:auto;min-height:0;box-shadow:none}
  .side{--panel:min(var(--side,17rem),50vw)}
  .app.has-detail .side{--panel:min(var(--side,17rem),30vw)}
  .detail{--panel:min(var(--detail,18rem),30vw);display:block}
  .peek-close,.menu,.detail-toggle{display:none!important}
}
@media (max-width:74.99rem){
  .app,.app.has-detail{grid-template-columns:minmax(0,1fr)}
  .side:not(:popover-open),.detail:not(:popover-open){display:none}
}
@media (max-width:48rem){
  .bar,.compose{padding-left:var(--s3);padding-right:var(--s3)}
  .keys{visibility:hidden}
  .mentions{left:var(--s3);right:var(--s3)}
  .mentions>div{grid-template-columns:auto minmax(0,1fr) auto}
  .mentions .role{display:none}
  /* 会話の画面は高さが惜しいので、見出しと参加者を詰める。表示の切り替えは 2 段目 */
  .bar{row-gap:var(--s1)}
  .bar h1{flex:1 1 calc(100% - 11rem);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .bar .tabs{order:1;margin-left:0}
  .bar #fold{order:1;margin-left:auto}
  .bar>a{display:none}
  .page{padding:var(--s4) var(--s3)}
  .timeline{padding:var(--s2) var(--s3) var(--s4)}
  .pending{padding:0 var(--s3) var(--s2)}
  .msg{grid-template-columns:1.75rem minmax(0,1fr);gap:var(--s2)}
  .avatar{width:1.75rem;height:1.75rem}
  /* 16px 未満の入力欄は、iPhone が拡大する */
  input,textarea,select{font-size:16px}
  .resizer{display:none}
  .page table,.page tbody,.page tr,.page td{display:block}
  .page thead{display:none}
  .page tr{border-bottom:1px solid var(--rule);padding:var(--s2) 0}
  .page td{display:flex;gap:var(--s3);border:0;padding:.1rem 0}
  .page td::before{content:attr(data-label);color:var(--ink-2);font-size:.75rem;flex:0 0 5.5rem}
  .panel tr{padding:var(--s2) var(--s3)}
  .panel td{padding:.1rem 0}
  .panel .button-row{flex-wrap:wrap;justify-content:flex-start}
}
@media (prefers-reduced-motion:reduce){button:active,.button:active{transform:none}}
`;
