// 页面顺序同时决定浏览器前进、后退时的过渡方向。分组与二级页共同定义设置路由。
const routes={
 visual:{title:'岩层',base:'daily',subs:['daily','rings','overview','conversations','summaries','features','anchors','rules','notes','dreams'],render(){
   if(!active)$('#strata-root').innerHTML=title('岩层')+'<div class="shell-empty">还没有记忆体<button type="button" data-create-memory>新建记忆体</button></div>';
 }},
 workshop:{title:'记忆体设置',groups:[['injection','mining','compact','automatic'],['access','gateway','context'],['transfer','logs','more']],
   parents:{repair:'context',trim:'context',rebuild:'context',mcp:'more',materials:'mining',manual:'mining',imports:'transfer',export:'transfer'},
   aliases:{recording:'workshop/mining',registration:'me/registration',plugins:'me/plugins',adapters:'me/adapters'},render:()=>renderPrefs(false)},
 me:{title:'我的',groups:[['memories','api','look'],['plugins','adapters','services','devices'],['general','about']],parents:{registration:'adapters'},render:()=>renderPrefs(true)},
 home:{title:'概况',subs:['settings'],render:renderHome}
};
const order=Object.keys(routes);
function resolve(page,sub){
 if(!Object.hasOwn(routes,page))page='visual';
 const aliases=routes[page].aliases;
 if(aliases&&Object.hasOwn(aliases,sub))[page,sub]=aliases[sub].split('/');
 const def=routes[page];
 if(!(def.subs?.includes(sub)||def.groups?.some(group=>group.includes(sub))||Object.hasOwn(def.parents||{},sub)))sub=def.base||'';
 return {page,sub};
}
function current(){return active}function route(){return {...r}}
function url(id,page,sub,extra={}){const path=(id?`#/m/${encodeURIComponent(id)}/${page}`:`#/${page}`)+(sub?'/'+encodeURIComponent(sub):'');const q=new URLSearchParams();if(extra.date)q.set('date',extra.date);return path+(q.size?'?'+q:'')}
function parse(){
 const [path,search]=location.hash.slice(1).split('?'),parts=path.split('/').filter(Boolean);
 let id,[page,sub]=parts;
 if(page==='m')[,id,page,sub]=parts;
 try{id=id&&decodeURIComponent(id);sub=decodeURIComponent(sub||'')}catch{id='';sub=''}
 return {id,...resolve(page,sub),date:new URLSearchParams(search).get('date')||undefined};
}
let flight=null,inFlight=false,selfHash=null,suppressVT=false;
function silent(fn){const prev=suppressVT;suppressVT=true;try{return fn()}finally{suppressVT=prev}}
function transition(update,direction='next'){
 if(inFlight||suppressVT)return update();
 if(matchMedia('(prefers-reduced-motion: reduce)').matches)return update();
 if(typeof document.startViewTransition!=='function'){update();return}
 const history=direction==='history';
 flight?.skipTransition();
 document.documentElement.dataset.slide=history?'history':direction==='prev'||direction<0?'prev':'next';
 let token;
 token=document.startViewTransition(async()=>{
  if(token!==flight)return;
  inFlight=true;
  try{
   update();
   if(history){const ready=window.Strata?.whenReady?.();if(ready)await Promise.race([ready,new Promise(r=>setTimeout(r,700))]);}
  }finally{inFlight=false}
 });
 flight=token;token.ready.catch(()=>{});
 token.finished.finally(()=>{if(flight===token){flight=null;delete document.documentElement.dataset.slide}});
}
function goHash(next){
 if(location.hash===next)return transition(apply);
 selfHash=next;location.hash=next;transition(apply);
}
function navigate(page,sub='',extra={}){
 const next=resolve(page,sub);
 goHash(url(active?.id,next.page,next.sub,extra));
}
let routeLife=new AbortController();
function apply(){
 if(!ready)return;
 const next=parse();
 if(next.page!=='workshop')$('.page[data-page=workshop]').replaceChildren();
 if(next.page!=='me')$('#prefs-global').replaceChildren();
 if(next.page!=='me'&&next.page!=='workshop')modelReturn=null;
 let m=memories.find(x=>x.id===next.id);
 const missing=memories.length>0&&next.id&&!m;
 if(missing){toast('该记忆体不可用，请重新选择');Object.assign(next,{page:'me',sub:'memories',date:undefined})}
 active=m=missing?null:m||memories.find(x=>x.id===saved.currentId)||memories[0]||null;
 if(m?.configured===false){
   if(next.page!=='me')Object.assign(next,{page:'me',sub:'memories',date:undefined});
   active=m=memories.find(x=>x.configured!==false)||null;
 }
 if(r.memoryId!==m?.id||r.page!==next.page||r.sub!==next.sub||r.date!==next.date){
   routeLife.abort();routeLife=new AbortController();
 }
 r=Object.freeze({memoryId:m?.id,page:next.page,sub:next.sub,date:next.date});
 saved.currentId=m?.id||null;persist();
 const canonical=url(m?.id,r.page,r.sub,r);
 if(location.hash!==canonical)history.replaceState(null,'',canonical);
 document.body.dataset.page=r.page;
 document.querySelectorAll('.nav-item[data-go]').forEach(b=>{
   b.classList.toggle('is-on',b.dataset.go===r.page);
   b.setAttribute('aria-current',b.dataset.go===r.page?'page':'false');
 });
 viewVersion++;
 Strata.mount(m,r,routeLife.signal);
 routes[r.page].render();
 document.title=`${m?.label?m.label+' · ':''}${routes[r.page].title} · 磐石记忆`;
}
function selectMemory(id){if(!memories.some(m=>m.id===id))return;goHash(url(id,r.page,r.sub,r))}
function bindRouter(){
window.addEventListener('hashchange',()=>{
 if(selfHash===location.hash){selfHash=null;return}
 const next=parse();
 const base=routes[next.page].base||'';
 transition(()=>{apply();window.scrollTo(0,0)},next.page!==r.page?(order.indexOf(next.page)-order.indexOf(r.page)||'next'):(next.sub===base&&r.sub!==base?'prev':'next'));
});
}
