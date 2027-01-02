// 入力欄・候補・表示の切り替え・添付
export const COMPOSE = `.compose{position:relative;border-top:1px solid var(--rule);background:var(--paper-2);padding:var(--s3) var(--chat-side)}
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
.mentions{position:absolute;left:var(--chat-side);right:var(--chat-side);bottom:calc(100% - var(--s2));z-index:5;max-width:34rem;max-height:16rem;overflow-y:auto;margin:0;padding:var(--s1);background:var(--paper);border:1px solid var(--rule);border-radius:var(--r);box-shadow:0 8px 24px oklch(15% .02 265 / .18)}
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

`;
