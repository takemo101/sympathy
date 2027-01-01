// 外枠：左右のパネルと、その中身・モーダル
export const SHELL = `.app{position:relative;display:grid;grid-template-columns:auto minmax(0,1fr);grid-template-rows:minmax(0,1fr);height:100vh;height:100dvh}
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

`;
