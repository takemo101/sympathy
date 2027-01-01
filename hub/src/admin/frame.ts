// 非信頼の HTML を動かす枠（ADR-0012）。オリジンのない文書にし、通信と外の読み込みを止める
export const FRAME_CSP =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

/**
 * アーティファクトのアプリは `<form>` を使えるようにする。送信の合図をスクリプトが受けるためで、
 * どこかへ送ることは `form-action 'none'` が止めたまま
 */
export const ARTIFACT_CSP = FRAME_CSP.replace('sandbox allow-scripts;', 'sandbox allow-scripts allow-forms;');

/** 枠の高さを中身に合わせるために知らせる（会話の中の HTML） */
export const FRAME_HEAD = `<!doctype html><meta charset="utf-8"><script>addEventListener('load',()=>{const send=()=>parent.postMessage({sympathyHeight:Math.ceil(document.documentElement.getBoundingClientRect().height)},'*');new ResizeObserver(send).observe(document.documentElement);send()})</script>`;

/**
 * アーティファクトの枠に足す `window.sympathy`（F21・F22）。枠は通信できないので、読み書きと呼び出しは親の画面に頼む
 * （`client/artifact.ts`）。
 * - `state`：皆で共有する値。書いた値は、すぐ自分の画面に反映する
 * - `db.collection(名前)`：記録の表。`watch` は、誰かが変えるたびに取り直す
 * - `api(接続先, path, 指定)`：管理者が登録した相手を呼ぶ
 */
export const ARTIFACT_HEAD = `<!doctype html><meta charset="utf-8"><script>(()=>{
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
db:{collection},
api:async(connection,path,options={})=>{
const body=options.body===undefined||typeof options.body==='string'?options.body:JSON.stringify(options.body);
const r=await ask({sympathy:'api',request:{connection,path,method:options.method??'GET',body}});
let data=r.body;if(r.type.includes('json'))try{data=JSON.parse(r.body)}catch{}
return{status:r.status,ok:r.status>=200&&r.status<300,data,text:r.body}}};
parent.postMessage({sympathy:'ready'},'*')})()</script>`;
