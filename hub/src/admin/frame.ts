// 非信頼の HTML を動かす枠（ADR-0012）。オリジンのない文書にし、通信と外の読み込みを止める
import { LIMITS } from '../../../shared/protocol.ts';

export const FRAME_CSP =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src 'none'; connect-src 'none'; webrtc 'block'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

/**
 * アーティファクトのアプリは `<form>` と手元のファイルの表示を使える。送信の合図をスクリプトが受けるためで、
 * どこかへ送ることは `form-action 'none'` が止めたまま
 */
export const ARTIFACT_CSP = FRAME_CSP.replace('sandbox allow-scripts;', 'sandbox allow-scripts allow-forms;')
  // 利用者が選んだファイルは、その場で表示できる（どこへも送らない）
  .replace('img-src data:;', 'img-src data: blob:;')
  .replace("media-src 'none';", 'media-src blob:;');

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
 * アーティファクトの枠に足す `window.sympathy`（F21・F22・F25）。枠はハブと直接は話せないので、親の画面に頼む
 * （`app/lib/artifact/bridge.ts`）。
 * - `state`：皆で共有する値。書いた値は、すぐ自分の画面に反映する
 * - `db.collection(名前)`：記録の表。`watch` は、誰かが変えるたびに取り直す
 * - `send`・`download`・`open`：親の画面が内容を見せて、本人が確かめてから行う
 * - `files`：このワークスペースの共有ファイル（F31）の一覧・読み取り・保存。保存は、本人が確かめてから行う
 * - `presence`：いま開いている人と、その場だけの値
 * - リンクを押したら `open` に回す。エラーと、CSP で止められた通信は、親に知らせる
 */
const HEAD = `<!doctype html><meta charset="utf-8"><script>(()=>{
const up=(message)=>parent.postMessage(message,'*');
addEventListener('securitypolicyviolation',(e)=>{if(/^https?:/.test(e.blockedURI))up({sympathy:'blocked',uri:e.blockedURI})});
const report=(text)=>up({sympathy:'error',text:String(text).slice(0,${LIMITS.artifactErrorText})});
addEventListener('error',(e)=>{if(e.message)report(e.message+(e.lineno>OFFSET?' ('+(e.lineno-OFFSET)+' 行目)':''))});
addEventListener('unhandledrejection',(e)=>report(e.reason?.message??e.reason));
const log=console.error.bind(console);console.error=(...a)=>{report(a.map(String).join(' '));log(...a)};
let state={},seen=false,n=0,people=[];const waiting=new Map(),watchers=new Set(),tables=new Set(),here=new Set(),first=Promise.withResolvers();
const tell=()=>{for(const f of watchers)f(state)};
const ask=(message)=>{const id=++n,done=Promise.withResolvers();waiting.set(id,done);up({...message,id});return done.promise};
addEventListener('message',(e)=>{const d=e.data;if(e.source!==parent||!d)return;
if(d.sympathy==='state'){state=d.state;seen=true;first.resolve();tell();for(const f of tables)f()}
else if(d.sympathy==='presence'){people=d.people;for(const f of here)f(people)}
else if(d.sympathy==='result'){const w=waiting.get(d.id);waiting.delete(d.id);if(w)d.error?w.reject(new Error(d.error)):w.resolve(d.value)}});
const collection=(name)=>{
const run=(op,more)=>ask({sympathy:'db',request:{...more,op,collection:name}});
return{
add:(data)=>run('add',{data}),get:(id)=>run('get',{id}),update:(id,data)=>run('update',{id,data}),remove:(id)=>run('remove',{id}),
list:(query)=>run('list',query),
watch:(f,query)=>{const again=()=>run('list',query).then(f);tables.add(again);again();return()=>tables.delete(again)}}};
const open=(url)=>ask({sympathy:'open',url:String(url)});
window.sympathy={
state:{
get:()=>first.promise.then(()=>state),
watch:(f)=>{watchers.add(f);if(seen)f(state);return()=>watchers.delete(f)},
set:(key,value)=>{state={...state};if(value===null||value===undefined)delete state[key];else state[key]=value;tell();
return ask({sympathy:'set',key:String(key),value})}},
db:{collection},
presence:{watch:(f)=>{here.add(f);f(people);up({sympathy:'presence'});return()=>here.delete(f)},set:(value)=>up({sympathy:'presence',value:value??null})},
send:(value,options)=>ask({sympathy:'send',value,to:options?.to}),
download:(name,data)=>ask({sympathy:'download',name:String(name),blob:data instanceof Blob?data:new Blob([data])}),
files:{
list:()=>ask({sympathy:'files',op:'list'}),
read:(name)=>ask({sympathy:'files',op:'read',name:String(name)}),
save:(name,content,options)=>ask({sympathy:'files',op:'save',name:String(name),blob:content instanceof Blob?content:new Blob([content]),base:options?.base})},
open};
addEventListener('click',(e)=>{const link=e.target.closest?.('a[href]');if(link&&/^https?:/i.test(link.getAttribute('href'))){e.preventDefault();open(link.href).catch(()=>{})}},true);
up({sympathy:'ready'})})()</script>`;

/** エラーの行番号は、足したスクリプトの行数を引いて、アプリの HTML の行にする */
export const ARTIFACT_HEAD = HEAD.replaceAll('OFFSET', String(HEAD.split('\n').length - 1));
