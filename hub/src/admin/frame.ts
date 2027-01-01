// 非信頼の HTML を動かす枠（ADR-0012）。オリジンのない文書にし、通信と外の読み込みを止める
export const FRAME_CSP =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src 'none'; connect-src 'none'; webrtc 'block'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

/**
 * アーティファクトのアプリは `<form>` を使えるようにする。送信の合図をスクリプトが受けるためで、
 * どこかへ送ることは `form-action 'none'` が止めたまま
 */
export const ARTIFACT_CSP = FRAME_CSP.replace('sandbox allow-scripts;', 'sandbox allow-scripts allow-forms;');

/**
 * 管理者が許可した版（F22）：HTTPS の相手と通信でき、外のスクリプト・様式・画像・字体・映像を読める。
 * オリジンのない文書のままで、送信・別の文書への移動・枠の入れ子は許さない。`eval` は許さない
 */
export const NETWORK_CSP = [
  'sandbox allow-scripts allow-forms',
  "default-src 'none'",
  "script-src 'unsafe-inline' https:",
  "style-src 'unsafe-inline' https:",
  'img-src data: blob: https:',
  'font-src data: https:',
  'media-src blob: https:',
  'connect-src https:',
  "webrtc 'block'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join('; ');

/** 枠の高さを中身に合わせるために知らせる（会話の中の HTML） */
export const FRAME_HEAD = `<!doctype html><meta charset="utf-8"><script>addEventListener('load',()=>{const send=()=>parent.postMessage({sympathyHeight:Math.ceil(document.documentElement.getBoundingClientRect().height)},'*');new ResizeObserver(send).observe(document.documentElement);send()})</script>`;

/**
 * アーティファクトの枠に足す `window.sympathy`（F21・F22）。枠は通信できないので、読み書きと呼び出しは親の画面に頼む
 * （`client/artifact.ts`）。
 * - `state`：皆で共有する値。書いた値は、すぐ自分の画面に反映する
 * - `db.collection(名前)`：記録の表。`watch` は、誰かが変えるたびに取り直す
 * - 外部への通信が CSP で止められたら親に知らせる（画面が、許可を求める帯を出す）
 */
export const ARTIFACT_HEAD = `<!doctype html><meta charset="utf-8"><script>(()=>{
addEventListener('securitypolicyviolation',(e)=>{if(/^https?:/.test(e.blockedURI))parent.postMessage({sympathy:'blocked',uri:e.blockedURI},'*')});
let state={},seen=false,n=0;const waiting=new Map(),watchers=new Set(),tables=new Set(),first=Promise.withResolvers();
const tell=()=>{for(const f of watchers)f(state)};
const ask=(message)=>{const id=++n,done=Promise.withResolvers();waiting.set(id,done);parent.postMessage({...message,id},'*');return done.promise};
addEventListener('message',(e)=>{const d=e.data;if(e.source!==parent||!d)return;
if(d.sympathy==='state'){state=d.state;seen=true;first.resolve();tell();for(const f of tables)f()}
else if(d.sympathy==='result'){const w=waiting.get(d.id);waiting.delete(d.id);if(w)d.error?w.reject(new Error(d.error)):w.resolve(d.value)}});
const collection=(name)=>{
const run=(op,more)=>ask({sympathy:'db',request:{...more,op,collection:name}});
return{
add:(data)=>run('add',{data}),get:(id)=>run('get',{id}),update:(id,data)=>run('update',{id,data}),remove:(id)=>run('remove',{id}),
list:(query)=>run('list',query),
watch:(f,query)=>{const again=()=>run('list',query).then(f);tables.add(again);again();return()=>tables.delete(again)}}};
window.sympathy={
state:{
get:()=>first.promise.then(()=>state),
watch:(f)=>{watchers.add(f);if(seen)f(state);return()=>watchers.delete(f)},
set:(key,value)=>{state={...state};if(value===null||value===undefined)delete state[key];else state[key]=value;tell();
return ask({sympathy:'set',key:String(key),value})}},
db:{collection}};
parent.postMessage({sympathy:'ready'},'*')})()</script>`;
