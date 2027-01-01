// 画面の幅と、動きの設定による切り替え
export const RESPONSIVE = `/* 左右のパネル：広い画面では常設の列、狭い画面ではサイドピーク */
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
