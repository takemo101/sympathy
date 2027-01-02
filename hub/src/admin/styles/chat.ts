// 会話の発言と、処理中の行
export const CHAT = `.chat-log{background:var(--paper-2)}
/* 広い画面では、会話と入力欄を中央の 1 列にする。端に寄せると、自分の発言と返事が離れて読みにくい */
.main{--chat:56rem;--chat-side:max(var(--s5),calc(50% - var(--chat) / 2))}
.timeline{list-style:none;margin:0;padding:var(--s4) var(--chat-side) var(--s4);display:flex;flex-direction:column;gap:var(--s4)}
.day{display:flex;gap:var(--s3);align-items:center;color:var(--ink-2);font-size:.75rem;font-weight:600}
.day::before,.day::after{content:"";flex:1;border-top:1px solid var(--rule)}
.msg{display:grid;grid-template-columns:2rem minmax(0,1fr);gap:var(--s3)}
.avatar{display:grid;place-items:center;width:2rem;height:2rem;border-radius:var(--r);font-weight:700;font-size:.85rem;color:var(--paper)}
.hue0{background:var(--av0)}.hue1{background:var(--av1)}.hue2{background:var(--av2)}.hue3{background:var(--av3)}.hue4{background:var(--av4)}.hue5{background:var(--av5)}
.content{min-width:0}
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
.pending{list-style:none;margin:0;padding:0 var(--chat-side) var(--s3)}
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

`;
