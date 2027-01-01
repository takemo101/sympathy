// 本文の領域：見出し・表・一覧・参加者
export const PAGE = `.main{display:flex;flex-direction:column;min-width:0;min-height:0}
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

`;
