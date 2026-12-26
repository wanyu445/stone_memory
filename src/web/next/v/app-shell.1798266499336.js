// 清单操作由入口注入，外壳只维护导航与本机引用。
window.MemoryShell=((entry)=>{
'use strict';
const $=s=>document.querySelector(s), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const STORE=entry.storeKey;let saved={};try{saved=JSON.parse(MemoryStore.getItem(STORE)||'{}')}catch(_){}
let memories=[],snapshotAt='',active=null,r={page:'visual',sub:'daily'},viewVersion=0,toastTimer,ready=false;
const scenarios={accompany:'情感陪伴',coding:'编程日志',study:'学习','life-supervision':'生活监督'};
const icon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16M5.5 8h1M5.5 12h1"/></svg>';
function persist(){try{MemoryStore.setItem(STORE,JSON.stringify(saved));return true}catch(_){toast('浏览器存储空间不足，未能保存');return false}}
function toast(text){let el=$('.shell-toast');if(!el){el=document.createElement('div');el.className='shell-toast';el.role='status';document.body.append(el)}el.textContent=text;el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,2600)}
function avatar(m,size=''){const a=saved.edits?.[m.id]?.avatar;return `<span class="shell-avatar" ${size?`style="width:${size}px;height:${size}px"`:''}>${a?`<img src="${esc(a)}" alt="">`:esc(m.label?.slice(0,1)||'石')}</span>`}
function time(v){if(!v)return '暂无记录';const d=new Date(v);return Number.isNaN(+d)?String(v):new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(d)}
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

// 两个任务各自打开、校验和保存，切换记忆体时清掉旧弹窗。
function bindMiningPrompts(el,flow,label,signal,notify){
  if(!flow)return;
  for(const button of el.querySelectorAll('[data-prompt]')){
    const task=button.dataset.prompt,title=button.querySelector('span').textContent;
    const source=button.querySelector('small');
    function update(){
      const current=flow.read(task);
      source.textContent=current.error?'读取失败':current.source;
      return current;
    }
    async function latest(){
      button.disabled=true;
      try{
        const row=await flow.read(task,signal);
        if(!signal.aborted)source.textContent=row.label;
        return row;
      }catch{source.textContent='读取失败';return {error:'无法读取提示词，请重试'}}
      finally{button.disabled=false}
    }
    if(flow.remote)latest();else update();
    button.onclick=async()=>{
      const current=flow.remote?await latest():update();
      if(signal.aborted||!el.isConnected)return;
      if(current.error){notify(current.error);return;}
      const d=document.createElement('dialog');d.className='ex191 mining-prompt';
      d.setAttribute('aria-label',title);
      d.innerHTML=`<header><button data-cancel>取消</button><strong></strong><button data-save>保存</button></header>
        <section class="ex191-edit">
          <p class="ex191-meta" data-source></p>
          <textarea rows="9" spellcheck="false" aria-describedby="prompt-feedback"></textarea>
          <p id="prompt-feedback" role="status" class="ex191-meta"></p>
          <details><summary>${flow.remote?'查看内置模板':'查看默认示例'}</summary><p data-example></p><button data-use>${flow.remote?'填入内置模板':'填入示例'}</button></details>
          ${flow.remote&&current.source==='memory'?'<details><summary>恢复默认 · 查看恢复后的内容</summary><p data-fallback></p><button data-reset>清除本库自定义</button></details>':''}
          <details><summary>可用变量</summary><p>{aiName} 助手名称<br>{userName} 用户名称<br>{subjectPronoun} 人称代词<br>{relationshipTimeline} 关系时间线</p></details>
          <p class="ex191-meta">${flow.remote?'只影响当前记忆体的后续生成，不会立即运行。':`只保存到此浏览器，不会修改正式配置，也不会${task==='feature'?'提取特征':'生成摘要'}。`}</p>
        </section>`;
      const q=s=>d.querySelector(s),text=q('textarea'),status=q('[role=status]'),save=q('[data-save]');
      q('strong').textContent=title;
      q('[data-source]').textContent=`${label} · ${current.label||current.source}`;
      q('[data-example]').textContent=current.defaultText;
      text.setAttribute('aria-label',title);text.value=current.text;
      function check(){
        const error=flow.validate(task,text.value);
        text.setAttribute('aria-invalid',String(!!error));
        status.className=error?'ex191-error':'ex191-meta';
        status.textContent=error||(text.value===current.text?(flow.remote?'当前生效内容':'当前模拟内容'):'校验通过 · 尚未保存');
        save.disabled=!!error||text.value===current.text;
      }
      check();text.oninput=check;
      q('[data-use]').onclick=()=>{text.value=current.defaultText;check();text.focus();};
      const close=()=>{d.close();d.remove();signal.removeEventListener('abort',close);};
      q('[data-cancel]').onclick=close;
      d.oncancel=e=>{e.preventDefault();close();};
      signal.addEventListener('abort',close,{once:true});
      async function commit(reset){
        if(signal.aborted||!d.open||d.inert)return;
        d.inert=true;status.textContent='正在校验并保存…';
        const result=await flow.save(task,text.value,current,reset,signal);
        if(signal.aborted||!d.open)return;
        d.inert=false;
        if(result.ok){source.textContent=result.row.label;close();notify(result.message);return}
        status.className='ex191-error';status.textContent=result.message;
        if(result.locked){save.disabled=true;text.oninput=null;q('[data-use]').disabled=true;if(q('[data-reset]'))q('[data-reset]').disabled=true}
      }
      if(q('[data-reset]')){
        q('[data-fallback]').textContent=current.fallbackLabel+'\n'+current.fallbackText;
        q('[data-reset]').onclick=()=>{if(confirm(`清除「${label}」的${title}自定义？将使用${current.fallbackLabel}，未保存的输入将丢弃。`))commit(true)};
      }
      save.onclick=()=>{
        if(signal.aborted||!d.open||save.disabled)return;
        if(flow.remote)return commit(false);
        const result=flow.save(task,text.value,current.version);
        if(!result.ok){
          status.className='ex191-error';status.textContent=result.message+' 请先复制未保存内容，再关闭重开。';
          save.disabled=true;text.oninput=null; q('[data-use]').disabled=true;return;
        }
        update();close();notify(result.message);
      };
      el.append(d);d.showModal();
    };
  }
}

// 时间取自当前快照，摘要归属日不等于后台任务完成时间。
async function recentStatus(el,m){
 const line=el.querySelector('.pref-recent');
 const short=d=>d?`${+d.slice(5,7)}/${+d.slice(8,10)}`:'暂无';
 try{
  const {summaryDate:summary,chatDate,chatTime:stamp}=await MemoryAPI.getLatestActivity(m);
  const chat=short(chatDate)+(stamp?' '+stamp.slice(0,5):'');
  const full=chatDate?chatDate+(stamp?' '+stamp:''):'暂无';
  if(!line.isConnected)return;
  line.innerHTML=`<span>对话 ${esc(chat)}</span><span>摘要${summary?'至':' '}${esc(short(summary))}</span>`;
  line.title=`快照最近对话：${full} · 最近摘要日期：${summary||'暂无'}`;
  line.setAttribute('aria-label',line.title);
 }catch{line.textContent='暂时无法读取记录'}
}
function row(title,value='',action='',sub=''){return `<${action?'button':'div'} class="row shell-link-row" ${action?`type="button" data-shell-action="${esc(action)}"`:''}><span class="row-body"><span class="row-title">${esc(title)}</span>${sub?`<span class="row-sub">${esc(sub)}</span>`:''}</span><span class="row-tail"><span class="row-value">${esc(value)}</span>${action?'<span class="shell-chev" aria-hidden="true">›</span>':''}</span></${action?'button':'div'}>`}
function group(title,body,scope=''){return `<section class="section"><h2 class="section-title shell-group-subtitle"><span>${esc(title)}</span>${scope?`<span class="shell-scope">${esc(scope)}</span>`:''}</h2><div class="group">${body}</div></section>`}
function title(text,back=''){return `${back?`<button class="shell-back" data-shell-action="${esc(back)}">‹ 返回</button>`:''}<header class="shell-title"><h1>${esc(text)}</h1></header>`}
function empty(target){target.innerHTML='<div class="shell-empty">还没有记忆体<button type="button" data-create-memory>新建记忆体</button></div>'}
function counts(m,d){const c=m.counts||{};return {conversations:c.messages??c.conversations??d.conversations.reduce((n,x)=>n+x.count,0),summaries:c.summaries??c.feelings??d.events.filter(e=>e.kind==='summaries').length,notes:c.notes??d.notes.length,dreams:c.dreams??d.dreams.length}}
function dateLabel(v){const p=String(v||'').slice(0,10).split('-');return p.length===3?`${Number(p[1])} 月 ${Number(p[2])} 日`:String(v||'')}
function monthSpan(a,b){const out=[];if(!a||!b)return out;const start=a.slice(0,7),end=b.slice(0,7);let y=Number(start.slice(0,4)),mo=Number(start.slice(5,7)),guard=0;while(guard++<400){const k=`${y}-${String(mo).padStart(2,'0')}`;out.push(k);if(k===end)break;mo++;if(mo>12){mo=1;y++}}return out}
function activityChart(m){const days=(m.activity||[]).filter(x=>x&&x.date).sort((a,b)=>a.date.localeCompare(b.date));if(!days.length)return '';const first=(m.firstContentDate||days[0].date).slice(0,10),last=(m.lastContentDate||days[days.length-1].date).slice(0,10);const months=monthSpan(first,last);if(!months.length)return '';
const tick=(n,max)=>n?Math.max(6,Math.round(n/max*72)):3;
if(months.length===1){const key=months[0],[y,mo]=key.split('-').map(Number),lastDay=new Date(Date.UTC(y,mo,0)).getUTCDate();const perDay=new Map();for(const x of days){if(x.date.slice(0,7)===key)perDay.set(x.date.slice(8,10),x.conversations||0)}const max=Math.max(1,...perDay.values());const bars=[];const axis=[];for(let dnum=1;dnum<=lastDay;dnum++){const k=String(dnum).padStart(2,'0');const n=perDay.get(k)||0;bars.push(`<span class="shell-bar${n?'':' is-off'}${n&&n===max?' is-max':''}" style="height:${tick(n,max)}px" title="${dnum} 日 · ${n} 条对话"></span>`);axis.push(`<span>${dnum%7===1?dnum:''}</span>`)}const peakDay=[...perDay.entries()].filter(([,v])=>v===max&&v>1)[0];const peak=peakDay?`<b class="shell-peak">最多 ${Number(peakDay[0])} 日 · ${max} 条</b>`:'';return `<div class="shell-chart is-days" role="img" aria-label="${Number(key.slice(5,7))} 月每天有没有记录">${peak}<div class="shell-bars">${bars.join('')}</div><div class="shell-axis">${axis.join('')}</div></div>`}
const per=new Map();for(const x of days){const k=x.date.slice(0,7);per.set(k,(per.get(k)||0)+1)}const max=Math.max(1,...months.map(k=>per.get(k)||0));const cross=first.slice(0,4)!==last.slice(0,4);const maxKey=months.find(k=>(per.get(k)||0)===max);const bars=months.map(k=>{const n=per.get(k)||0;const peak=n&&n===max;return `<span class="shell-bar${n?'':' is-off'}${peak?' is-max':''}" style="height:${tick(n,max)}px" title="${Number(k.slice(5,7))} 月 · ${n} 天"></span>`}).join('');const axis=months.map(k=>`<span>${cross?k.slice(2,4)+'/'+Number(k.slice(5,7)):Number(k.slice(5,7))}</span>`).join('');const peak=max>1?`<b class="shell-peak">最多 ${Number(maxKey.slice(5,7))} 月 · ${max} 天</b>`:'';return `<div class="shell-chart" role="img" aria-label="${dateLabel(first)} 至 ${dateLabel(last)} 的每月记录天数">${peak}<div class="shell-bars">${bars}</div><div class="shell-axis">${axis}</div></div>`}
function renderHome(){const el=$('.page[data-page="home"]');if(!active)return empty(el);renderSettings(el);}
function renderSettings(el){const m=active;const hasAvatar=!!saved.edits?.[m.id]?.avatar;const formal=!!entry.profile;
 const gender=m.userGender==='女'?'female':m.userGender==='男'?'male':m.userGender==='其他'?'unspecified':(m.userGender||'unspecified');
 el.innerHTML=`
<header class="profile-header">
  <button type="button" data-shell-action="workshop">返回</button>
  <h1>编辑资料</h1>
  <button type="submit" form="memory-properties">完成</button>
</header>
<div class="profile-avatar shell-avatar-row">
  <label class="profile-avatar-upload">${avatar(m,76)}<span>点击可编辑头像</span><input id="memory-avatar-file" type="file" accept="image/png,image/jpeg,image/webp" hidden></label>
  ${hasAvatar?'<button class="profile-avatar-remove" type="button" data-shell-action="remove-avatar">移除头像</button>':''}
</div>
<form id="memory-properties" class="profile-form">
  <div class="group"><div class="shell-fields">
    <label class="shell-field">名称<input name="label" maxlength="40" value="${esc(m.label)}" required></label>
    <label class="shell-field">AI 名字<input name="aiName" ${formal?'required':''} maxlength="40" value="${esc(m.aiName||'')}"></label>
    <label class="shell-field">用户名字<input name="userName" ${formal?'required':''} maxlength="40" value="${esc(m.userName||'')}"></label>
    <label class="shell-field">用户性别<select name="userGender">${[["unspecified","不设置"],["female","女"],["male","男"]].map(([v,t])=>`<option value="${v}" ${gender===v?"selected":""}>${t}</option>`).join("")}</select></label>
    <label class="shell-field">场景<select name="scenario">${Object.entries(scenarios).map(([k,v])=>`<option value="${k}" ${m.scenario===k?'selected':''}>${v}</option>`).join('')}</select></label>
  </div></div>
  <p class="shell-note">${formal?'名称、称呼、性别和场景会保存到正式服务；头像仅保存在本浏览器。':'仅保存到本浏览器，不修改正式记忆体。'}</p>
  <p class="shell-note profile-status" data-profile-status role="status" aria-live="polite" hidden></p>
</form>`+(m.local?group('草稿',row('删除此草稿','','delete-draft')):'');
 bindProfile(el,m);}
function profileStatus(el,text,error=false){const p=el?.querySelector('[data-profile-status]');if(!p)return;p.textContent=text;p.classList.toggle('is-error',error);p.hidden=!text}
function fillProfile(form,fields){for(const [key,value] of Object.entries(fields||{})){const input=form.elements[key];if(input&&value!=null)input.value=value}}
function bindProfile(el,m){
 const form=el.querySelector('#memory-properties');if(!form)return;
 const flow=entry.profile?.(m);let busy=false;
 form.onsubmit=async e=>{
  e.preventDefault();
  const vals=Object.fromEntries(new FormData(form));vals.label=String(vals.label||'').trim();
  if(!vals.label){profileStatus(el,'请输入名称',true);form.elements.label?.focus();return}
  if(flow){
   if(busy)return;
   busy=true;const version=viewVersion;profileStatus(el,'');
   try{
    const result=await flow.submit(vals);
    if(version!==viewVersion||!form.isConnected)return;
    if(result.saved&&result.fields)fillProfile(form,result.fields);
    if(result.saved){
     const f=result.fields||{};
     memories=result.rows||memories.map(x=>x.id===m.id?{...x,label:f.label,aiName:f.aiName,userName:f.userName,userGender:f.userGender,scenario:f.scenario}:x);
     reloadMemoryEdits();
     try{const key=prefKey(m.id);if(MemoryStore.getItem(key))MemoryStore.setItem(key,JSON.stringify({...readPrefs(m.id),name:f.label}))}catch{}
     apply();toast(result.message||'资料已保存');return;
    }
    profileStatus(el,result.message||'资料未保存',true);
   }catch(error){if(version===viewVersion&&form.isConnected)profileStatus(el,error.message||'保存失败',true)}
   finally{busy=false}
   return;
  }
  saved.edits??={};saved.edits[m.id]={...(saved.edits[m.id]||{}),...vals};
  if(!persist())return;
  reloadMemoryEdits();
  try{const key=prefKey(m.id);if(MemoryStore.getItem(key))MemoryStore.setItem(key,JSON.stringify({...readPrefs(m.id),name:active.label}))}catch{}
  apply();toast('属性已保存在本浏览器');
 };
}
// 设置首页按用户任务分组；图标跟随主题强调色。
const prefArt={
 injection:'M3 11l9-7 9 7-9 7zM3 15l9 7 9-7M12 2v9m-3-3 3 3 3-3',
 mining:'M3 16l8-8 5 5-8 8H3zM10 9l4-4 5 5-4 4M18 2v4m-2-2h4M14 20h7',
 compact:'M3 6h18v4H3zM5 10v10h14V10M10 14h4M6 3h12',
 automatic:'M20 10A8 8 0 1 0 20 15M20 5v5h-5M12 7v5l3 2',
 access:'M10 14a4 4 0 0 0 6 0l4-4a4.25 4.25 0 0 0-6-6l-2 2M14 10a4 4 0 0 0-6 0l-4 4a4.25 4.25 0 0 0 6 6l2-2',
 gateway:'M4 4h16a1 1 0 0 1 1 1v11H9l-6 4V5zM7 9h10m-10 3h6',
 context:'M4 4h12v16H4zM8 8h4m-4 4h4m7-5h2v11h-2',
 transfer:'M7 3v14m-4-4 4 4 4-4M17 21V7m-4 4 4-4 4 4',
 logs:'M4 3h16v18H4zM8 8h8m-8 4h6m-6 4h4',
 more:'M3 6h4m4 0h10M3 12h11m4 0h3M3 18h5m4 0h9M7 4h4v4H7zM14 10h4v4h-4zM8 16h4v4H8z',
 memories:'M3 5h5v15H3zM8 5h5v15H8zM14 5l4-1 3 15-4 1zM5 9h1',
 api:'M14 14a6 6 0 1 0-4-4l-7 7v4h4v-3h3zM16 8h.2',
 look:'M12 3a9 9 0 1 0 0 18c5 0-1-6 4-6 8 0 6-12-4-12zM7 11h1m3-4h1m3 2h1m-8 6h1',
 plugins:'M3 4h7a2.5 2.5 0 1 1 5 0h5v6a2.5 2.5 0 1 0 0 5v5h-6a2.5 2.5 0 1 0-5 0H3v-6a2.5 2.5 0 1 0 0-5z',
 adapters:'M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0zM12 18v4',
 services:'M3 12h4l3-8 4 16 3-8h4',
 devices:'M4 3h16v10q0 5-8 9-8-4-8-9zM8 12l3 3 5-6',
 about:'M12 3a9 9 0 1 0 .01 0M12 7v1m-2 3h2v6m-2 0h4'
};
const prefNames={injection:'记忆注入',mining:'生成摘要',compact:'记忆整理',automatic:'自动化',access:'接入与绑定',gateway:'聊天网关',context:'上下文管理',transfer:'数据导入与导出',logs:'运行记录',more:'更多设置',memories:'记忆体管理',api:'API 配置',look:'外观与主题',plugins:'插件与扩展',adapters:'平台适配器',services:'后台服务',devices:'设备与访问',general:'通用设置',about:'关于',mcp:'MCP 权限',repair:'线程检查与修复',rebuild:'重建上下文',trim:'永久裁剪',materials:'摘要素材',manual:'手动生成摘要',registration:'客户端 MCP 注册',imports:'导入对话',export:'导出档案'};
const prefKey=id=>MemoryStore.keys(id).settings;
function readPrefs(id){
 let cfg={};try{cfg=JSON.parse(MemoryStore.getItem(prefKey(id)))||{}}catch{}
 const bounded=(v,d,max)=>Number.isInteger(v)?Math.max(0,Math.min(max,v)):d;
 return {...cfg,profile:'optimized',windowDays:bounded(cfg.windowDays,1,3),keepToolPairs:bounded(cfg.keepToolPairs,10,30)};
}
let modelReturn=null;
function prefsRoot(global,m){
 const page=global?'me':'workshop',groups=routes[page].groups;
 const detail={access:(m?.bindingCount??m?.bindings?.length)?(m.bindingCount??m.bindings.length)+' 个窗口':'未绑定',mining:scenarios[m?.scenario],memories:m?.label||'暂无',look:({glass:'玻璃',paper:'默认',haze:'薄雾'})[document.body.dataset.ui],api:window.ProviderChoices?.().length?window.ProviderChoices().length+' 个模型':''};
 const links=groups.map(list=>`<div class="group pref-list">${list.map(k=>`<button class="pref-link" data-shell-action="${page}/${k}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="${prefArt[k]||prefArt.more}"/></svg><span>${prefNames[k]}</span><small>${esc(detail[k])}</small><i></i></button>`).join('')}</div>`).join('');
 const bio=global?'':`<button class="group shell-card pref-bio" data-shell-action="home/settings">${avatar(m,46)}<span>${esc(m.label)}<small class="pref-recent">读取最近记录…</small></span><i></i></button>`;
 return `<div class="pref-home"><h1>${global?'我的':'记忆体设置'}</h1>${global?'':'<input type="search" aria-label="搜索设置项" placeholder="搜索设置项" class="pref-search">'}${bio}${links}<p class="shell-note" hidden>没有匹配的设置</p></div>`;
}
function filterPrefs(host){
 const aliases={context:'重建 修复 线程 工具链 裁剪',automatic:'自动 监听 同步 录入 摘要 压缩',transfer:'文件 对话 备份',injection:'预算 Markdown 导出 重要度',compact:'压缩 隐藏',look:'背景 壁纸 字体 颜色 主题工坊',mining:'摘要 特征 提示词 编辑 模型 素材',api:'密钥 服务商 模型',access:'窗口 平台',more:'MCP 权限 删除',adapters:'MCP 注册',gateway:'模型 回流'};
 host.querySelector('.pref-search').oninput=e=>{
  const t=e.target.value.trim().toLowerCase();let found=false;
  for(const b of host.querySelectorAll('.pref-link,.pref-bio')){const k=b.dataset.shellAction.split('/')[1];b.hidden=!(b.textContent+' '+(aliases[k]||'')).toLowerCase().includes(t);found||=!b.hidden}
  for(const g of host.querySelectorAll('.pref-list'))g.hidden=!g.querySelector('button:not([hidden])');host.querySelector('.shell-note').hidden=found;
 };
}
function renderPrefs(global=false){
 const m=active,version=viewVersion,page=global?'me':'workshop',host=global?$('#prefs-global'):$('.page[data-page=workshop]');
 const k=r.sub;
 if(global)$('#prefs-look').hidden=k!=='look';
 if(!global&&!m)return empty(host);
 const el=document.createElement('div');el.className='pref-view';host.replaceChildren(el);
 const returning=modelReturn?.id===m?.id&&modelReturn?.sub===k&&!global;
 const cfg=returning?modelReturn.state:readPrefs(m?.id),conf=m?.rebuild||{},bindings=m?.bindings||[];
 if(!(global&&k==='api'&&modelReturn?.id===m?.id))modelReturn=null;
 if(!k){el.innerHTML=prefsRoot(global,m);if(!global){filterPrefs(el);recentStatus(el,m)}return}
 const parent=routes[page].parents[k]||'';
 const back=()=>navigate(page,parent),go=key=>page+'/'+key;
 const header=`<header class="pref-head"><button data-shell-action="${go(parent)}" aria-label="返回">‹</button><h1>${esc(prefNames[k]||'设置')}</h1></header>`;
 if(global&&k==='api')return window.ProviderPage(el,{memory:m,back:()=>modelReturn?navigate('workshop',modelReturn.sub):back(),toast});
 const note=text=>`<p class="shell-note">${esc(text)}</p>`;
 const block=(name,body,foot='')=>group(name,body)+(foot?note(foot):'');
 const link=(key,value='')=>row(prefNames[key],value,go(key));
 const remote=t=>row(t,'需连接服务','unavailable');
 const field=(label,control)=>`<label class="pref-field"><span>${esc(label)}</span>${control}</label>`;
 const toggle=(key,label,v=false)=>field(label,`<input type="checkbox" role="switch" data-opt="${key}" ${(cfg[key]??v)?'checked':''}>`);
 const select=(key,label,values,v)=>field(label,`<select data-opt="${key}">${values.map(([id,name])=>`<option value="${esc(id)}" ${String(cfg[key]??v)===String(id)?'selected':''}>${esc(name)}</option>`).join('')}</select>`);
 const num=(key,label,v,max)=>field(label,`<input type="number" inputmode="numeric" min="0" max="${max}" required data-opt="${key}" value="${esc(cfg[key]??v)}">`);
 const range=(key,label,v,max)=>field(label,`<input type="range" min="0" max="${max}" data-opt="${key}" value="${esc(cfg[key]??v)}"><output>${esc(cfg[key]??v)}</output>`);
 const choices=window.ProviderChoices?.()||[];
 const model=key=>window.ProviderFields?.render(key)||select(key,'模型',[['','未选择'],...choices.map(c=>[c.id,c.label])],'')+row('管理 API 配置','','me/api');
 const engine=(mode,key,initial)=>window.ProviderFields?.render(key)||select(mode,'执行方式',[['subagent','本地 Subagent'],['api','API']],initial)+`<div data-when="${mode}" data-value="api">${model(key)}</div>`;
 const unavailable=note('当前为本机预览，未连接运行服务。');
 let body='';
 if(global){
  switch(k){
   case 'look':break;
   case 'memories':body=block('切换记忆体 · '+entry.source,(memories.length?memories.map(x=>libraryRow(x,m?.id)):[note('还没有记忆体')]).join('')+'<button class="pref-field" data-create-memory>＋ 新建记忆体</button>');break;
   case 'plugins':body=block('内置功能',row('日常','','visual/daily')+row('星轨','','visual/rings')+row('笔记','','visual/notes'))+block('扩展',remote('管理已安装模块')+remote('开发者工具'));break;
   case 'adapters':body=block('接入方式',link('registration')+remote('适配器注册表'))+block('当前记忆体',row('管理绑定',m?.label,'workshop/access'));break;
   case 'registration':body=block('客户端',remote('查看已注册客户端')+remote('注册 MCP 服务'),'客户端注册只建立连接。具体开放哪些能力，由每个记忆体分别授权。');break;
   case 'services':body='<div data-automation></div>';break;
   case 'devices':body=block('当前入口','<p class="access-address" data-current-entry></p>')+
     block('安装到桌面','<div data-install></div>','安装只添加入口。查看记忆仍需连接服务并登录，不支持离线阅读。')+
     block('局域网访问','<div role="status" data-lan></div>','HTTP 为明文传输，请勿在公共网络中使用或分享令牌。');break;
   case 'general':body=block('日常',field('默认日历视图','<select id="prefs-cal"><option value="week">周历</option><option value="month">月历</option></select>'),'和日常页的展开、收起同步。')+block('本机数据',row('保存位置','当前浏览器')+row('日期时区','北京时间'));break;
   case 'about':body=block('磐石记忆',row('版本','1.3.0-preview.1 · 新前端预览')+(window.MemoryMockCore?row('快照时间',time(snapshotAt)):row('数据来源','正式服务')),window.MemoryMockCore?'当前为快照模式，不同浏览器和预览地址之间不会同步。':'记忆数据来自正式服务；主题、头像等本机偏好只保存在当前浏览器。');break;
   default:body=unavailable;
  }
 }else switch(k){
  case 'automatic':body='<div data-automation></div>';break;
  case 'mining':{
   const prompt=(task,title)=>window.MemoryMockCore||window.MemoryHTTPRoutes?.template?`<button class="pref-field pref-link" data-prompt="${task}"><span>${title}</span><small></small><i></i></button>`:remote(title);
   body=block('摘要生成',row('生成场景',scenarios[m.scenario]||m.scenario,'home/settings')+engine('minerMode','minerModel',m.minerMode||'subagent'))+
     block('生成提示词',prompt('summary','摘要提示词')+prompt('feature','特征提示词'),window.MemoryMockCore?'快照不含正式提示词。两项分别保存，默认显示模拟示例。':'只修改当前记忆体，下一次生成时生效。')+
     block('内容与任务',row('查看与编辑摘要','','visual/summaries')+link('materials')+link('manual')+link('logs'));break;
  }
  case 'materials':body=block('素材范围',row('对话原文','默认素材')+toggle('useTools','包含工具调用与结果')+toggle('excludeInjected','排除重复注入内容',true),'仅影响后续生成摘要的素材范围，不删除任何原文。');break;
  case 'compact':body=block('精简模型',engine('compactMode','compactModel','subagent'))+block('整理方式',remote('预览摘要精简')+remote('预览长期隐藏'),'精简保留原稿；隐藏的经历仍可搜索。常驻内容优先保护。')+block('内容管理',row('查看全部经历','','visual/summaries')+link('automatic'));break;
  case 'gateway':body=block('聊天模型',window.ProviderFields?.render('chatModel')||select('gatewayMode','模型来源',[['host','由聊天端选择'],['gateway','由网关选择']],'host')+`<div data-when="gatewayMode" data-value="gateway">${model('chatModel')}</div>`+link('injection'),'聊天端选模型时，记忆服务只提供记忆块和接收已完成的对话。此处不会改变聊天端路由。')+block('对话回流',remote('回流记录')+remote('待补录对话'),'补录只重试保存，不重新生成回复。');break;
  case 'access':body='<div data-windows></div>';break;
  case 'mcp':body=block('允许使用的模块',(m.mcpModules||[]).map(id=>row(id,'快照已启用')).join('')||row('暂无模块'))+block('权限',remote('修改模块授权')+row('客户端注册','','me/registration'));break;
  case 'context':{
   const targets=bindings.filter(b=>/claude|codex/i.test(b.provider));
   body=block('目标窗口',targets.length?select('target','绑定',targets.map(b=>[b.id,b.provider+' · '+(b.externalThreadId||b.id).slice(-8)]),targets.find(b=>b.primary)?.id||targets[0].id):link('access','尚无兼容窗口'))+block('重建默认值',range('windowDays','保留活跃日',1,3)+range('keepToolPairs','保留工具组',10,30)+toggle('watermark','水位线模式')+num('contextWindowTokens','窗口上限',conf.contextWindowTokens||0,10000000),'窗口上限填 0 表示自动识别。水位线模式从最近经历对应的原文开始保留，定位失败时退回活跃日。');
   if(targets.length)body+=block('窗口维护',link('rebuild')+link('repair')+link('trim'));break;}
  case 'rebuild':case 'repair':case 'trim':{
   const list=bindings.filter(b=>/claude|codex/i.test(b.provider)),target=list.find(b=>b.id===cfg.target)||list.find(b=>b.primary)||list[0];
   body=target?block('目标窗口',row(target.provider,'','',target.externalThreadId||target.id)+row('保留活跃日',cfg.windowDays)+row('保留工具组',cfg.keepToolPairs))+block('操作',remote(k==='repair'?'检查线程结构':k==='trim'?'选择裁剪内容':'预览重建结果'),k==='repair'?'发现问题后才备份、修复并复查。':k==='trim'?'永久裁剪同时影响活动线程和归档原文，无法撤销。':'预览不会修改线程。确认后才会执行重建。'):block('目标窗口',link('access','尚无兼容窗口'));break;}
  case 'more':body=block('访问与扩展',link('mcp')+row('插件与扩展','','me/plugins'))+block('高级维护',remote('检查数据库')+(m.local?row('删除本机草稿','','delete-draft'):row('删除记忆体','',entry.library?'remove-library':'unavailable')));break;
  case 'transfer':body=block('导入',link('imports')+row('笔记与文件','','visual/notes')+row('人格与规则','','visual/rules'))+block('导出',link('export','ZIP')+row('导出记忆包','Markdown / JSON','workshop/injection'),'档案用于保存历史记录，记忆包只包含筛选后的注入内容。');break;
  case 'imports':break;
  case 'export':
  case 'manual':case 'logs':case 'injection':break;
  default:body=unavailable;
 }
 el.innerHTML=header+body;
 if(!global&&['injection','context','rebuild','trim','gateway'].includes(k)&&!m.local&&window.MemoryHTTPRoutes?.strategy){
   el.innerHTML=header;
   return mountStrategy(el,m,block,routeLife.signal,k,back,window.MemoryHTTPRoutes);
 }
 if(k==='context')explain(el,k);
 if(!global&&k==='access')mountWindows(el.querySelector('[data-windows]'),m,block,routeLife.signal);
 if(global&&k==='devices')mountWebAccess(el,routeLife.signal);
 if(global&&k==='general'){
  const cal=el.querySelector('#prefs-cal');try{cal.value=MemoryStore.getItem(MemoryStore.calendarKey)||'week'}catch{}
  cal.onchange=()=>{try{MemoryStore.setItem(MemoryStore.calendarKey,cal.value);toast('已保存日历偏好')}catch{toast('未能保存')}};
 }
 if(k==='automatic'||k==='services')mountAutomation(el.querySelector('[data-automation]'),global?null:m,block,routeLife.signal);
 const picker=el.querySelector('[data-miner-picker]');
 if(picker)window.ProviderFields.mount(picker,m,selection=>{modelReturn={id:m.id,sub:k,state:{...cfg,selection}}},cfg.selection,()=>navigate('me','api'));
 if(k==='mining')bindMiningPrompts(el,miningPromptSession(m),m.label,routeLife.signal,toast);
 if(el.querySelector('[data-opt]'))bindPrefs(el,m,cfg);
 if(!global)bindDataPage(el,m,k,version,back,block,remote);
}
function bindPrefs(el,m,cfg){
 const fields=[...el.querySelectorAll('[data-opt]')];
 const sync=()=>{
  for(const box of el.querySelectorAll('[data-when]'))box.hidden=fields.find(x=>x.dataset.opt===box.dataset.when).value!==box.dataset.value;
  for(const slider of el.querySelectorAll('[type=range]'))slider.nextElementSibling.textContent=slider.value;
 };
 el.addEventListener('input',sync);sync();
 const manage=el.querySelector('[data-shell-action="me/api"]');
 if(manage)manage.addEventListener('click',()=>{
  modelReturn={id:m.id,sub:r.sub,state:{...cfg,...Object.fromEntries(fields.map(f=>[f.dataset.opt,f.value]))}};
 });
 el.insertAdjacentHTML('beforeend','<p class="shell-note">保存到此浏览器，不会启动任务或修改服务端。</p><button class="pref-save">保存本机设置</button>');
 el.querySelector('.pref-save').onclick=()=>{
  const next={...readPrefs(m.id),name:m.label};
  for(const f of fields){if(!f.reportValidity())return;next[f.dataset.opt]=f.type==='checkbox'?f.checked:['range','number'].includes(f.type)?f.valueAsNumber:f.value}
  next.profile='optimized';next.windowDays=Math.min(3,next.windowDays);next.keepToolPairs=Math.min(30,next.keepToolPairs);
  if(next.gatewayMode==='host')delete next.chatModel;
  if(next.compactMode==='subagent')delete next.compactModel;
  if(next.minerMode==='subagent')delete next.minerModel;
  try{MemoryStore.setItem(prefKey(m.id),JSON.stringify(next));toast('已保存到本机')}catch{toast('存储空间不足，未保存')}
 };
}
async function bindDataPage(el,m,k,version,back,block,remote){
 if(!['manual','logs','imports','export','injection'].includes(k))return;
 const current=()=>version===viewVersion&&el.isConnected;
 if(k==='imports')return mountFileImports(el,m,block,routeLife.signal);
 if(k==='manual'&&!m.local&&window.MemoryHTTPRoutes?.generate)return mountManual(el,m,block,routeLife.signal);
 if(k==='export')return backupPage(el,m,current);
 el.insertAdjacentHTML('beforeend','<p class="shell-note">读取快照中…</p>');
 try{
  const data=await MemoryAPI.getMemoryData(m);if(!current())return;el.lastElementChild.remove();
  if(k==='injection'){const rules=await RuleService.preview(m,data.rules);if(!current())return;window.InjectionPage(el,{memory:m,data:{...MemoryExperienceService.preview(m,data),rules},back,toast});explain(el,k);return}
  const days=data.conversations||[],counts=new Map((data.days||[]).filter(d=>d.summaries).map(d=>[d.date,d.summaries]));for(const e of data.events)if(e.kind==='summaries')counts.set(e.date,(counts.get(e.date)||0)+1);
  if(k==='logs')el.insertAdjacentHTML('beforeend',block('快照概况',row('最近快照',time(data.snapshotAt))+row('对话日期',days.length+' 天')+row('有经历的日期',counts.size+' 天'))+block('任务记录',remote('摘要生成报告')+remote('整理报告')+remote('重建与异常记录'),'快照不包含运行日志，无法据此判断任务是否成功。'));
  else{
   el.insertAdjacentHTML('beforeend',block('选择日期',days.length?`<label class="pref-field">日期<select>${days.map(d=>`<option>${esc(d.date)}</option>`).join('')}</select></label><div data-meta></div>`:row('暂无对话'))+block('手动任务',remote('生成所选日期的摘要')+remote('为指定片段补生成摘要'),'未连接后端，不会向模型发送对话。'));
   const pick=el.querySelector('select');if(pick){pick.onchange=()=>{const d=days[pick.selectedIndex];el.querySelector('[data-meta]').innerHTML=row('当日对话',d.count+' 条')+row('已有经历',(counts.get(d.date)||0)+' 则')+`<button class="pref-field" data-event-date="${esc(d.date)}">回看当天 ›</button>`};pick.onchange()}
  }
 }catch{if(current())el.insertAdjacentHTML('beforeend',row('读取失败，点击重试','','retry'))}
}
function backupPage(el,m,current){
  const root=document.createElement('section');el.append(root);
  root.innerHTML=group('备份对象',`<label class="pref-field"><span>记忆体</span><select aria-label="选择备份记忆体" data-backup-memory>${memories.map(b=>`<option value="${esc(b.id)}" ${b.id===m?.id?'selected':''}>${esc(b.label)}</option>`).join('')}</select></label><div data-backup-stats></div>`)+
    group('完整备份',row('快照与全部对话','按日保存')+row('本机草稿与设置','含头像、封面'))+
    '<p class="shell-note">导出所选记忆体的网页快照与此浏览器的本机改动。不是服务器数据库备份，不含全局 API 配置、登录凭证或外部附件。ZIP 未加密，原文和草稿可能包含隐私，请妥善保管。</p><button type="button" class="pref-save" data-backup-zip>下载完整备份 · ZIP</button><p class="shell-note" role="status" aria-live="polite"></p>';
  const q=s=>root.querySelector(s),sel=q('select'),btn=q('[data-backup-zip]'),out=q('[role=status]');
  const selected=()=>memories.find(b=>b.id===sel.value);
  sel.onchange=()=>{
    const target=selected(),c=target?.counts||{};btn.disabled=!target;out.textContent='';
    q('[data-backup-stats]').innerHTML=target?.local?row('来源','本机草稿'):target?row('对话',`${c.conversations??c.messages??'—'} 条`)+row('经历',`${c.summaries??'—'} 则`):row('暂无可备份的记忆体');
  };sel.onchange();
  btn.onclick=async()=>{
    const target=selected();if(!target||btn.disabled||!current())return;
    const id=target.id,label=target.label,live=()=>current()&&sel.value===id;
    if(!confirm(`下载「${label}」的完整 ZIP？包含全部对话原文和本机草稿，文件未加密。`))return;
    btn.disabled=sel.disabled=true;out.textContent='正在读取本机草稿…';
    try{
      if(memories.filter(x=>x.id===id).length!==1)throw {backupHint:'记忆体标识异常，已停止备份。'};
      let summary='';
      const blob=await MemoryAPI.exportMemory(target,{live,progress(message,stats){
        if(!live())return;
        if(stats)summary=`${stats.days} 天 · ${stats.total} 条对话 · `;
        else out.textContent=message;
      }});
      if(!live())return;
      const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download=String(label).replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,60)+'-备份-'+new Date().toISOString().slice(0,10)+'.zip';
      document.body.append(link);try{link.click()}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),60000)}
      out.textContent=`已生成「${label}」备份 · ${summary}${Math.ceil(blob.size/1024).toLocaleString()} KB`;
    }catch(error){if(live())out.textContent=error.backupHint||'快照、本机草稿读取或压缩失败，未生成完整备份。请刷新重试。'}
    finally{btn.disabled=sel.disabled=false}
  };
}

function explain(el,kind){
 const injection=kind==='injection';
 const anchor=el.querySelector(injection?'.inj-page header':'.pref-head');if(!anchor)return;
 const paragraphs=injection?[
 '数量限制经历条数，重要度过滤普通经历，字符预算限制整包大小。规则与常驻经历优先；字符不是模型 token。',
 'DSH、Claude Code、Codex｜动态重建时装入筛选后的记忆和近期原文，让同一窗口继续长对话。',
 '其他 Harness｜开窗时注入记忆，参数控制这一次带入多少内容。',
 '聊天网关｜预览下一次请求带入的记忆。导出记忆包不包含聊天原话。'
 ]:[
 '重建把长期记忆、近期对话和必要的工具记录重新放入有限的窗口。它不是重新生成摘要，也不会让模型永久记住一切。',
 '活跃日｜按有对话的日期倒数，跳过空白日。保留更多原文能接上近期话题，但会挤占窗口。',
 '工具组｜一次调用和对应结果成一组。保留太少可能丢失任务进度；过多的大结果会让窗口更快填满。',
 '以上参数用于下一次重建，不删除归档原文。'
 ];
 anchor.insertAdjacentHTML('beforeend',`<button type="button" class="why206" aria-label="${injection?'记忆注入':'上下文重建'}说明" aria-expanded="false" aria-controls="why-${kind}"><span>?</span></button>`);
 const btn=anchor.lastElementChild,tip=document.createElement('aside');tip.id='why-'+kind;tip.className='why-box group';tip.hidden=true;tip.innerHTML=paragraphs.map(t=>`<p>${esc(t)}</p>`).join('');anchor.after(tip);
 let pinned=false;
 const show=open=>{tip.hidden=!open;btn.setAttribute('aria-expanded',String(open));if(!open)pinned=false};
 btn.onclick=()=>{pinned=!pinned;show(pinned)};
 btn.onpointerenter=e=>{if(e.pointerType==='mouse')show(true)};
 btn.onpointerleave=e=>{if(!pinned&&e.pointerType==='mouse')show(false)};
 btn.onblur=()=>show(false);btn.onkeydown=e=>{if(e.key==='Escape')show(false)};
}
function libraryRow(x,currentId){
 const pending=x.configured===false;
 const status=pending?'待配置':x.local?'本机草稿':x.configured?'可浏览':'';
 const action=pending?'data-configure-library':'data-select-memory';
 const info=[x.id===currentId?'当前':'',status].filter(Boolean).join(' · ');
 return `<button class="pref-field pref-memory" aria-current="${x.id===currentId}" ${action}="${esc(x.id)}">${avatar(x,36)}<span>${esc(x.label)}</span><small>${info}${pending?' · 继续配置':''}</small></button>`;
}
let libraryDialogVersion=0;
async function libraryDialog(action,target){
 const generation=++libraryDialogVersion;
 const flow=entry.library(target),version=viewVersion;
 const dialog=document.createElement('dialog');dialog.className='shell-dialog library-dialog';
 const remove=action==='remove',configure=action==='configure';
 let blocked,impact;
 if(remove){
   try{({reason:blocked,impact}=await flow.preview())}
   catch(error){blocked='无法预览删除影响：'+error.message}
   if(version!==viewVersion||generation!==libraryDialogVersion)return;
 }
 const field=(title,key,value='')=>`<label class="shell-field">${title}<input required autocomplete="off" name="${key}" value="${esc(value)}"></label>`;
 const fields=remove?blocked?'':field('输入完整库名确认','confirmation'):
   field('名称','label',target?.label)+(configure?field('AI 称呼','ai',target.aiName)+field('你的称呼','user',target.userName)+
   `<label class="shell-field">场景<select name="scenario" required><option value="">请选择</option>${Object.entries(scenarios).map(([key,name])=>`<option value="${key}">${name}</option>`).join('')}</select></label>`:'');
 const note=remove?blocked||`将删除「${target.label}」的 ${impact.messages} 条对话、${impact.feelings} 条摘要、${impact.features} 条特征、${impact.notes} 篇笔记、${impact.files} 个库内文件和 ${impact.moduleDataFiles} 个插件文件，并移除 ${impact.bindings} 个绑定和本机引用。外部会话不删除。服务器保留备份，恢复需手动操作。`:
   configure?'保存到当前草稿，不绑定线程。':'先在正式服务创建空草稿，稍后可补充称呼和场景，无需绑定线程。';
 dialog.innerHTML=`<form><h2>${remove?'删除记忆体':configure?'继续配置':'新建记忆体'}</h2>
 <p class="shell-note" >${esc(note)}</p><div class="shell-fields">${fields}</div>
 <p role="status" class="shell-note"></p><div class="shell-dialog-actions">
 ${configure?'<button type="button" class="shell-action" data-remove>删除</button>':''}
 <button type="button" class="shell-action" data-close-dialog>${blocked?'知道了':'取消'}</button>
 ${blocked?'':`<button class="shell-save">${remove?'确认删除':configure?'保存':'创建草稿'}</button>`}</div></form>`;
 document.body.append(dialog);
 const form=dialog.querySelector('form'),save=form.querySelector('.shell-save'),status=form.querySelector('[role=status]');
 let busy=false;
 dialog.oncancel=e=>{if(busy)e.preventDefault()};
 dialog.onclose=()=>dialog.remove();
 form.querySelector('[data-remove]')?.addEventListener('click',()=>{dialog.close();libraryDialog('remove',target)});
 form.onsubmit=async e=>{
   e.preventDefault();if(blocked||busy)return;
   const fields=Object.fromEntries(new FormData(form));
   busy=true;status.textContent='正在处理…';
   for(const control of form.elements)control.disabled=true;
   try{
     const result=await flow.submit(action,fields);
     if(result.retry){
       status.textContent=result.message;save.textContent='刷新清单';
       form.querySelector('.shell-fields').replaceChildren();
       form.querySelector('[data-remove]')?.remove();
       form.querySelector('[data-close-dialog]').textContent='关闭';return;
     }
     dialog.close();acceptCatalog(result,version);
   }catch(error){status.textContent=error.message}
   finally{busy=false;for(const control of form.elements)control.disabled=false}
 };
 dialog.showModal();
}

function mountWebAccess(el,signal){
 const local=el.querySelector('[data-current-entry]');
 local.textContent=new URL('./',document.baseURI).href;
 StoneInstall.mount(el.querySelector('[data-install]'),signal);
 const host=el.querySelector('[data-lan]');
 async function refresh(){
   host.textContent='正在读取访问状态…';
   const result=await entry.access(signal);
   if(signal.aborted||!host.isConnected)return;
   const explanation={
     disabled:'局域网访问未开启。如需开启，在主机终端执行 stmem web lan enable。此命令会重启服务、重置令牌并使旧登录失效，请保存只显示一次的新令牌。',
     insecure:'未确认访问认证已启用，请先在主机检查安全设置，不要共享地址。',
     empty:`已开启，但没有可用的 IPv4 地址。请检查主机网络，确认端口 ${result.port} 可访问。`,
     enabled:'已开启。以下是正式服务地址，不是当前新版预览入口。请在同一可信网络中选择主机对应的地址。',
     unavailable:'快照模式不读取正式服务的局域网状态。',
     failed:'未能读取局域网状态，请检查连接和登录状态。'
   };
   host.innerHTML=`<p class="access-hint">${esc(explanation[result.state])}</p>`+
    (result.addresses||[]).map(url=>`<p class="access-address">${esc(url)}</p>`).join('');
   if(['failed','empty','disabled'].includes(result.state)){
     const retry=document.createElement('button');retry.type='button';retry.className='pref-field';retry.textContent='重新读取';retry.onclick=refresh;host.append(retry);
   }
 }
 refresh();
}

function mountWindows(host,m,block,signal){
 const flow=entry.windows(m),labels={primary:'设为主窗口',disable:'停止监听',enable:'开启监听',remove:'解除绑定',rebuild:'重建当前窗口',import:'导入窗口历史',revert:'撤回这批导入'};
 const instruction=`请调用 stmem_memory_bind，把当前窗口首次绑定到记忆体 ID「${m.id}」。使用当前窗口真实的 thread 和 provider，不要改绑其他窗口。`;
 const button=(key,title,sub='')=>`<button type="button" class="pref-field" data-window="${key}"><span>${esc(title)}</span>${sub?`<small>${esc(sub)}</small>`:''}</button>`;
 const text=value=>`<p class="window-text">${esc(value)}</p>`;
 const name=b=>({claude:'Claude Code',codex:'Codex',dsh:'DSH'})[b.provider]||b.provider;
 const current=()=>host.isConnected&&!signal.aborted;
 const busy=()=>{for(const b of host.querySelectorAll('button,select'))b.disabled=true};
 let data,target,previous;
 signal.addEventListener('abort',flow.cancel,{once:true});
 function display(html){host.innerHTML=html+'<p class="shell-note" role="status"></p>'}
 function status(value){host.querySelector('[role=status]').textContent=value}
 function fail(error){display(block('请重新核对',text(error.message)+button('refresh','刷新窗口列表')))}
 async function refresh(message=''){
   display(text('正在核对窗口…'));
   try{
     const next=await flow.list(signal);if(!current())return;
     data=next;const rows=data.bindings;
     if(previous){const count=rows.filter(b=>!previous.has(b.id)).length;message=count?`检测到 ${count} 个新窗口。`:'尚未检测到新窗口，请在目标窗口执行指令后重新查验。';if(count)previous=null}
     m.bindings=rows.map(b=>({...b,primary:b.id===data.primaryBindingId}));m.bindingCount=rows.length;m.bound=!!rows.length;
     target=rows.find(b=>b.id===target?.id)||rows.find(b=>b.id===data.primaryBindingId)||rows[0];
     draw(message);
   }catch(e){if(current())fail(e)}
 }
 function draw(message=''){
   flow.cancel();
   const rows=data.bindings;
   const state=b=>[b.id===data.primaryBindingId?'主窗口':'并行窗口',b.mode==='import_only'?'仅导入':b.enabled===false?'未监听':'已开启监听',b.readOnly?'只读':''].filter(Boolean).join(' · ');
   const choices=rows.map((b,i)=>`<button type="button" data-window="pick:${i}" aria-pressed="${target===b}" class="pref-field window-choice"><span>${esc(name(b))}<small>${esc(b.externalThreadId||b.id)}</small></span><small>${esc(state(b))}</small></button>`).join('');
   let body=block(`已绑定窗口 · ${rows.length}`,choices||text('还没有接入窗口。'));
   if(!flow.readOnly&&(!rows.length||rows.some(b=>!b.readOnly)))body+=block('接入新窗口',button('copy','复制接入指令',m.label)+button('refresh','重新查验窗口'),'在要接入的 Claude Code、Codex 或 DSH 窗口发送指令，完成后回到这里查验。首次绑定后，系统可能会自动同步对话并生成摘要。');
   if(target&&!flow.readOnly){
     const ops=flow.actions(target);
     const hint={direct:'仅此窗口',queue:'排队重建',host:'在 DSH 中执行'}[target.rebuildMode];
     body+=block('当前目标',text(`${name(target)} · ${target.externalThreadId}`)+(target.readOnly?text('该窗口仅供查看。'):ops.map(op=>button(op,labels[op],op==='primary'?'不改写对话':op==='rebuild'?hint:'')).join('')));
     const batches=target.batches||[];
     if(batches.length)body+=block('窗口导入记录',batches.map((b,i)=>text(`${b.id} · ${b.insertedCount} 条 · ${b.status==='reverted'?'已撤回':'已导入'}`)+(b.status==='applied'&&!target.readOnly?button('revert:'+i,labels.revert):'')).join(''));
   }
   display(body);if(message)status(message);
 }
 async function preview(action,batchId){
   busy();const plan=await flow.preview(target.id,action,batchId,signal);if(!current())return;
   if(plan.rebuildMode==='host'){
     display(block('重建当前窗口',text(`记忆体：${m.label}`)+text(`DSH · ${target.externalThreadId}`)+text('请在上面指定的 DSH 窗口中发送 /rebuild。指令只重建发送它的窗口，不会切换主窗口。')+button('command','复制 /rebuild'))+button('cancel','返回'));
     return;
   }
   const effects={primary:'只更换主窗口，不重建或改写会话。',enable:'按该库的自动化设置监听此窗口。',disable:'停止监听此窗口，已录入内容保留。',remove:'仅解除该窗口的绑定，不删除记忆体、历史记录或外部会话。',rebuild:plan.rebuildMode==='queue'?'将为这个 Claude Code 窗口提交重建队列，不改变主窗口。入队后请重载 Claude Code。':'只重建这个 Codex 窗口，不改变主窗口。请先退出此窗口，重建完成后重启 Codex。',import:`预计新增 ${plan.count} 条，跳过重复 ${plan.duplicates} 条。不会改写外部窗口。`,revert:`仅撤回批次 ${batchId} 新增的 ${plan.count} 条原文，不删除外部会话。`};
   const stops=(plan.stoppedBindingIds||[]).map(id=>data.bindings.find(b=>b.id===id)?.externalThreadId||id);
   display(block(labels[action],text(`记忆体：${m.label}`)+text(`${name(target)} · ${target.externalThreadId}`)+text(effects[action])+(stops.length?text('达到监听上限，将同时停止：'+stops.join('、')):''))+`<button type="button" class="pref-save" data-window="apply">确认${labels[action]}</button>`+button('cancel','取消'));
 }
 host.onclick=async event=>{
   const btn=event.target.closest('[data-window]');if(!btn||btn.disabled)return;
   const [op,i]=btn.dataset.window.split(':');
   try{
     if(op==='refresh')return refresh();
     if(op==='cancel')return draw();
     if(op==='pick'){target=data.bindings[i];return draw()}
     if(op==='command'){
       try{await navigator.clipboard.writeText('/rebuild');if(current())status('已复制，请到指定的 DSH 窗口发送。')}
       catch{if(current())status('请手动复制：/rebuild')}return;
     }
     if(op==='copy'){
       previous=new Set(data.bindings.map(b=>b.id));
       try{await navigator.clipboard.writeText(instruction);if(current())toast('已复制，请在目标窗口发送后重新查验')}
       catch{if(current()){const out=host.querySelector('[role=status]');out.textContent='请手动复制：'+instruction;out.scrollIntoView({block:'nearest'})}}return;
     }
     if(op==='apply'){
       busy();status('正在提交，请勿重复操作…');const result=await flow.apply(signal);if(!current())return;
       previous=null;const msg=result.action==='rebuild'?(result.queued?'已加入重建队列，请重载 Claude Code。':'当前窗口已重建，请重启 Codex。'):labels[result.action]+'已完成';toast(msg);return refresh(msg);
     }
     await preview(op,i==null?undefined:target.batches[i].id);
   }catch(e){if(current())fail(e)}
 };
 refresh();
}

function fileImportPort(id,request,invalidate,signal){
  const session=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
  const send=(path,options)=>request(id,path,{...options,headers:{...options.headers,'X-Import-Session':session}});
  const post=(path,data,read=false)=>send(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),...(read?{signal}:{})});
  const batch=(key,action)=>`imports/${encodeURIComponent(key)}/${action}`;
  return {
    list:()=>send('imports',{signal}),
    upload:file=>send('imports/preview',{method:'POST',signal,headers:{'X-File-Name':encodeURIComponent(file.name)},body:file}),
    page:(token,page)=>send(`imports/page?page=${page}`,{signal,headers:{'X-Import-Token':token}}),
    apply:importTokens=>post('imports',{importTokens}),
    again:key=>post(batch(key,'reimport'),{}),
    inspect:key=>post(batch(key,'revert'),{},true),
    revert:key=>post(batch(key,'revert'),{apply:true}),
    invalidate:()=>invalidate(id)
  };
}

// 切页后已发出的写继续占用同库锁；仅丢弃旧页面的通知。
const pendingFileImports=new Set();
function fileImportFlow(id,port,signal,render){
  const files=[],receipts=[];
  let inventory=null,busy=false,notice='',uncertain=false;
  const ready=()=>files.filter(f=>f.state==='ready');
  const unresolved=()=>uncertain||receipts.some(r=>!r.verified);
  const emit=()=>{
    if(!signal.aborted)render({files,inventory,busy,notice,receipts,locked:unresolved()||!inventory,count:ready().length});
  };
  async function run(message,fn,write=false){
    if(signal.aborted||busy)return;
    if(pendingFileImports.has(id)){notice='本库导入操作尚未完成，请稍后刷新历史。';emit();return}
    if(write&&(!inventory||unresolved()))return;
    busy=true;notice=message;if(write)pendingFileImports.add(id);
    try{emit();await fn()}catch{notice='读取失败，请重新核对。'}finally{
      if(write)pendingFileImports.delete(id);
      busy=false;emit();
    }
  }
  async function refresh(){
    try{
      const data=await port.list();
      if(!Array.isArray(data?.batches))throw Error();
      inventory=data;
      for(const r of receipts){
        if(!r.verified)r.verified=data.batches.some(b=>b.id===r.id&&b.status===r.status);
      }
      notice=uncertain?'提交结果未知，请核对历史，勿重复提交。':unresolved()?'已提交，尚未核对到对应批次，请刷新历史。':receipts.length?'已核对批次。':'';
    }catch{
      inventory=null;
      notice=uncertain?'提交结果未知，历史读取失败，请刷新核对。':receipts.length?'已提交，历史刷新失败，请重新核对。':'历史读取失败，请刷新后再操作。';
    }
  }
  const valid=(p,token)=>p?.token&&(!token||p.token===token)&&Array.isArray(p.rows)&&Number.isInteger(p.page)&&Number.isInteger(p.totalPages);
  function page(f,n){
    return run('正在读取预览…',async()=>{
      if(!ready().includes(f)||n<1||n>f.preview.totalPages)return;
      try{
        const p=await port.page(f.preview.token,n);
        if(!valid(p,f.preview.token)||p.page!==n)throw Error();
        f.preview=p;notice='';
      }catch{f.state='expired';notice='预览失效或读取失败，请重新选择该文件。'}
    });
  }
  function add(input){
    return run('正在逐个识别…',async()=>{
      for(const file of input){
        if(signal.aborted)return;
        const f={name:file.name,state:'invalid'};files.push(f);
        try{
          const p=await port.upload(file);
          if(valid(p)&&!files.some(other=>other.preview?.token===p.token)){f.preview=p;f.state='ready'}
        }catch{/* 单个文件无法识别不影响其余文件。 */}
        emit();
      }
      notice='请核对每个文件，仅导入待确认项。';
    });
  }
  function record(r,kind,name){
    if(!r?.batchId)throw Error();
    receipts.push({id:r.batchId,status:'applied',kind,inserted:r.inserted,duplicates:r.duplicates,name:name||r.sourceName});
  }
  async function submit(kind,key,selection=[]){
    try{
      const result=await port[kind](key);
      if(kind==='revert'){
        if(result?.batchId!==key||!Number.isInteger(result.removed))throw Error();
        receipts.push({id:key,status:'reverted',kind,removed:result.removed});
      }else if(kind==='again'){
        if(result.results?.length!==1||result.failed)throw Error();
        record(result.results[0],kind);
      }else{
        if(result.fileResults?.length!==selection.length)throw Error();
        selection.forEach((file,i)=>{
          const row=result.fileResults[i];
          if(row.status==='applied'){
            record(row.batch,kind,file.name);file.state='submitted';
          }else if(row.status==='not_submitted')file.state='skipped';
          else{uncertain=true;file.state='unknown'}
          file.preview=null;
        });
      }
      return !uncertain;
    }catch(e){
      const rejected=[401,403,404,409,410,422].includes(e?.status);
      uncertain=!rejected;
      for(const file of selection)if(file.state==='ready')file.state=rejected?'rejected':'unknown';
      return false;
    }finally{port.invalidate()}
  }
  async function finish(ok){
    if(signal.aborted)return;
    await refresh();
    if(!ok&&!uncertain)notice='服务拒绝了本次操作，请重新预览。'+notice;
  }
  function apply(){
    return run('正在核对全部待导入文件…',async()=>{
      const selection=ready();if(!selection.length)return;
      // 先定位失效文件；整组凭据由服务端在第一条写入前统一复核并认领。
      for(const f of selection){
        if(signal.aborted)return;
        try{
          const token=f.preview.token;
          if(!valid(await port.page(token,1),token))throw Error();
        }catch{f.state='expired';notice='预览已过期或无法核实，本次未提交任何文件。';return}
      }
      if(signal.aborted)return;
      notice=`正在导入 ${selection.length} 个文件…`;emit();
      await finish(await submit('apply',selection.map(f=>f.preview.token),selection));
    },true);
  }
  function history(kind,b,approve){
    return run('正在核对批次…',async()=>{
      if(!['again','revert'].includes(kind)||!inventory.batches.includes(b)||b.status!=='applied')return;
      let preview;
      if(kind==='revert'){
        preview=await port.inspect(b.id);
        if(preview?.batchId!==b.id||preview.reversible!==true||!Array.isArray(preview.protectedDates)||preview.protectedDates.length||!Number.isInteger(preview.remainingMessages)){
          notice=preview?.protectedDates?.length?'以下日期已生成摘要或正在生成，不能撤回：'+preview.protectedDates.join('、'):'该批次不可撤回。';return;
        }
      }
      if(signal.aborted||!approve(preview)){notice='已取消，未提交。';return}
      await finish(await submit(kind,b.id));
    },true);
  }
  return {add,page,apply,history,refresh:()=>run('正在读取导入历史…',refresh),remove(f){
    if(busy||signal.aborted||!files.includes(f)||['submitted','unknown'].includes(f.state))return;
    files.splice(files.indexOf(f),1);notice='';emit();
  }};
}

function mountFileImports(el,m,block,signal){
  const root=document.createElement('div');el.append(root);
  root.style.overflowWrap='anywhere';
  const line=text=>`<div class="pref-field"><span>${esc(text)}</span></div>`;
  if(!window.MemoryHTTPRoutes?.importFile||m.local){
    root.innerHTML=block('文件导入',line('文件预览、导入和撤回需要正式服务，快照不会写入。'));return;
  }
  const target=`${m.label}（${m.id}）`;
  const button=(action,title,disabled=false)=>`<button type="button" class="pref-field" data-import="${action}" ${disabled?'disabled':''}>${esc(title)}</button>`;
  const states={ready:'待确认',submitted:'已提交',unknown:'结果未知，勿重复导入',skipped:'未提交，请重新选择',invalid:'未能识别，请检查文件',expired:'预览失效，请重新选择',rejected:'提交被拒绝，请重新选择'};
  function fileRow(f,i){
    const p=f.preview;
    let html=line(f.name+' · '+states[f.state]);
    if(f.state==='ready'){
      html+=line(`${p.format||'对话'} · 原始 ${p.totalRows} 条，识别 ${p.valid} 条，过滤 ${(p.invalid||0)+(p.filtered||0)} 条 · ${p.firstDate||'—'} 至 ${p.lastDate||'—'}`);
      html+='<div style="max-height:32vh;overflow:auto">'+p.rows.map(r=>`<div class="pref-field"><span><small>${esc(r.timestamp)} · ${esc(r.role)}</small><br>${esc(r.context)}</span></div>`).join('')+'</div>';
      if(p.totalPages>1)html+=`<div style="display:flex;align-items:center;white-space:nowrap">${button('prev','上一页',p.page<=1)}<small>${p.page} / ${p.totalPages}</small>${button('next','下一页',p.page>=p.totalPages)}</div>`;
    }
    if(!['submitted','unknown'].includes(f.state))html+=button('remove','移出本次选择');
    return `<article data-index="${i}">${html}</article>`;
  }
  function batchRow(b,i,locked){
    const dates=b.sourceDates||[],active=b.status==='applied';
    const actions=active?`<div style="display:flex">${button('again','重导',locked)}${button('revert','撤回…',locked)}</div>`:'';
    return `<article data-index="${i}"><div class="pref-field"><span>${esc(b.sourceName)} · ${active?'已应用':b.status==='reverted'?'已撤回':'未核实'}<br><small>${esc(b.id)}<br>新增 ${Number(b.inserted)} 条 · 重复 ${Number(b.duplicates)} 条<br>${esc(dates[0]||'—')} 至 ${esc(dates.at(-1)||'—')}</small></span></div>${actions}</article>`;
  }
  function receipt(r){
    const text=r.kind==='revert'?`撤回 ${r.removed} 条，原始备份保留`:`${r.name} · 新增 ${r.inserted} 条，重复 ${r.duplicates} 条`;
    return line(`${r.verified?'已核对':'待核对'} · ${r.id} · ${text}${r.kind==='again'?'。已有摘要不会自动重新生成。':''}`);
  }
  root.innerHTML=block('导入对话文件',line('目标：'+target)+'<input hidden multiple type="file" accept=".json,.jsonl,.db,.sqlite,.sqlite3">'+button('choose','选择文件，可多选')+'<div data-files></div>','支持 JSON、JSONL 和 SQLite。只补充历史对话，不会接续窗口。')+
    '<p role="status" class="shell-note"></p><div data-receipts></div>'+block('导入历史',button('refresh','刷新历史')+'<div data-history></div>','撤回只移除该批次新增的对话，保留原始备份。已生成摘要或正在生成的日期不能撤回。');
  const q=s=>root.querySelector(s),input=q('input');
  const port=fileImportPort(m.id,window.MemoryHTTPRoutes.importFile,MemoryAPI.invalidate,signal);
  const flow=fileImportFlow(m.id,port,signal,({files,inventory,busy,notice,receipts,locked,count})=>{
    root.inert=busy;root.setAttribute('aria-busy',String(busy));q('[role=status]').textContent=notice;
    q('[data-files]').innerHTML=files.map(fileRow).join('')+(count?button('apply',`确认导入 ${count} 个文件`,locked):'');
    q('[data-receipts]').innerHTML=receipts.length?block('本次结果',receipts.map(receipt).join('')):'';
    q('[data-history]').innerHTML=inventory?line(`库内共 ${inventory.messages} 条对话 · ${inventory.dates} 天`)+(inventory.batches.map((b,i)=>batchRow(b,i,locked)).join('')||line('暂无导入批次')):'';
    root.onclick=e=>{
      const action=e.target.closest('[data-import]')?.dataset.import;if(!action||busy)return;
      const i=e.target.closest('article')?.dataset.index,f=files[i];
      switch(action){
        case 'refresh':return flow.refresh();
        case 'choose':return input.click();
        case 'remove':return flow.remove(f);
        case 'prev':case 'next':return flow.page(f,f.preview.page+(action==='prev'?-1:1));
        case 'apply':
          if(confirm(`将以下文件导入 ${target}？只补充新对话。\n`+files.filter(x=>x.state==='ready').map(x=>x.name).join('\n')))flow.apply();
          return;
        case 'again':case 'revert':{
          const b=inventory.batches[i];
          return flow.history(action,b,preview=>confirm(`${target} · ${b.sourceName} · ${b.id}\n`+(preview?`撤回该批次新增的 ${preview.remainingMessages} 条对话？原始备份会保留。`:'从原始备份重导？只补充新对话，不替换原文，已有摘要不会自动重新生成。')));
        }
      }
    };
  });
  input.onchange=()=>{const files=Array.from(input.files);input.value='';if(files.length)flow.add(files)};
  flow.refresh();
}

// 普通批次和选段队列独立查询。任何写请求都只发送一次。
function manualTasks(id,port,signal,render,notice,clock){
  let writing=false,serial=0,timer,days=[],timestamps=new Set(),targetDate='',locked=false;
  const running=s=>['queued','running','cancelling','pending'].includes(s);
  const read=(op,input={})=>port(id,op,input,signal);
  const pause=()=>{clock.cancel(timer);serial++};
  signal.addEventListener('abort',pause,{once:true});
  async function refresh(date=targetDate){
    pause();const version=serial;targetDate=date;
    try{
      const {job,dates}=await read('status');
      if(version!==serial||signal.aborted)return;
      if(!Array.isArray(dates)||!dates.every(d=>/^\d{4}-\d\d-\d\d$/.test(d.date))||job?.threadId&&job.threadId!==id)throw Error();
      const jobs=date?(await read('targeted-jobs',{date})).jobs:[];
      if(version!==serial||signal.aborted)return;
      if(!Array.isArray(jobs))throw Error();
      days=dates;locked=false;render({job,dates,jobs});
      if(running(job?.status)||jobs.some(j=>running(j.status)))timer=clock.later(()=>refresh(),2400);
    }catch{if(!signal.aborted&&version===serial)notice('未能核实进度，请刷新任务。')}
  }
  async function load(date){
    timestamps.clear();targetDate=date;
    if(!days.some(d=>d.date===date))throw Error();
    const result=await read('targeted-messages',{date});
    if(result.date!==date||targetDate!==date||!Array.isArray(result.rows)||signal.aborted)throw Error();
    timestamps=new Set(result.rows.map(r=>r.timestamp));await refresh(date);return result.rows;
  }
  async function submit(op,{dates=[],mode,overwrite=false,anchors=false,selected=[],instruction=''}){
    if(writing||locked||signal.aborted)return '请先刷新任务';
    if(!['start','flash-check','stop','targeted'].includes(op))return '未知操作';
    const date=dates[0];let input={};
    if(op!=='stop'&&(!date||dates.some(d=>!days.some(r=>r.date===d))))return '请选择有对话的日期';
    if(op==='flash-check')input={date};
    if(op==='start')input={dates,mode,forceDates:overwrite?dates:[],overwriteProtected:overwrite,removeAnchors:overwrite&&anchors};
    if(op==='targeted'){
      if(date!==targetDate||!selected.length||selected.some(t=>!timestamps.has(t)))return '请重新选择片段';
      input={date,mode,timestamps:[...new Set(selected)],instruction};
    }
    writing=true;pause();let message;
    try{
      const result=await port(id,op,input);
      if(op==='flash-check'){
        if(result.memoryId!==id||result.date!==date||result.model!=='deepseek-v4-flash')throw Error();
        message=result.ok===true?'DS Flash 自检通过，未写入摘要':result.code==='API_KEY_MISSING'?'请先配置 DeepSeek 密钥':'自检未通过：'+(result.code||'响应异常');
      }else if(op==='stop')message=result.stopped===true?'停止请求已受理，以任务状态为准':'未能确认停止，请查看进度';
      else if(op==='targeted'&&result.success===true&&result.job?.id)message=result.created===false?'已存在相同任务，未重复追加':'补生成已受理';
      else if(op==='start'&&result.job?.threadId===id&&result.job.id)message='生成请求已受理';
      else throw Error();
    }catch(e){locked=!e.unsubmitted;message=locked?'结果未知，先刷新核实，不要重复提交':'请求被拒绝，请检查权限或已有任务'}
    finally{writing=false}
    if(!signal.aborted&&!locked)await refresh();
    return message;
  }
  return {refresh,submit,load};
}

function mountManual(el,m,block,signal){
  const root=document.createElement('div');el.append(root);
  const btn=(key,label)=>`<button class="pref-field" data-task="${key}">${label}</button>`;
  root.innerHTML=block('对话日期 · 可多选','<div data-days style="max-height:32vh;overflow:auto"></div>')+
    block('手动任务',`<label class="pref-field">生成方式<select data-mode><option value="subagent">本地 Subagent</option><option value="api">API</option></select></label>`+
      btn('start','生成所选日期')+btn('overwrite','重新生成并覆盖…')+btn('flash-check','自检一次 · DS Flash')+btn('clip','选择片段补生成'),'自检仅发送所选第一天的首段对话，消耗一次模型额度，不保存结果。')+
    '<p class="shell-note" role="status"></p><div data-clip></div>'+block('任务进度','<div data-jobs></div>'+btn('refresh','刷新任务')+btn('stop','停止按日生成'))+
    '<section class="section manual-review-section"><h2 class="section-title shell-group-subtitle"><span>摘要审阅</span><span class="shell-scope" data-review-date></span></h2><div class="manual-review ex-list" data-review><p class="sm-hint">点击上方日期，查看这天的摘要。</p></div></section>';
  const q=s=>root.querySelector(s),notice=t=>{q('[role=status]').textContent=t};
  const mode=q('[data-mode]');mode.value=m.minerMode==='api'?'api':'subagent';
  const selection=()=>Array.from(root.querySelectorAll('[data-day]:checked'),n=>n.value);
  const label=s=>({queued:'排队中',running:'生成中',completed:'已完成',cancelled:'已取消',failed:'失败',completed_with_errors:'部分失败',completed_with_failures:'部分失败',cancelling:'请求停止中',pending:'待处理'})[s]||s;
  let signature='',clipDate='',chosen=new Set(),reviewDate='',reviewPage=1,reviewRows=[],reviewTotal=0,reviewTotalPages=1,reviewSerial=0,reviewSession=null;
  function render({dates,job,jobs}){
    const key=JSON.stringify(dates.map(d=>[d.date,d.messageCount,d.feelingCount]));
    if(signature!==key){
      const picked=selection(),list=q('[data-days]'),scroll=list.scrollTop;signature=key;
      if(reviewDate&&!dates.some(d=>d.date===reviewDate))reviewDate='';
      list.innerHTML=dates.map(d=>`<div class="pref-field manual-day-row window-choice" data-review-row="${esc(d.date)}" aria-pressed="${reviewDate===d.date}"><label class="manual-day-check" title="选择生成日期"><input type="checkbox" data-day value="${esc(d.date)}" ${picked.includes(d.date)?'checked':''} aria-label="选择 ${esc(d.date)} 生成摘要"></label><button type="button" class="manual-day-open" data-review-day="${esc(d.date)}" aria-pressed="${reviewDate===d.date}"><span>${esc(d.date)}</span><small>${Number(d.messageCount)} 条 · ${Number(d.feelingCount)} 则摘要</small></button></div>`).join('')||row('暂无对话');list.scrollTop=scroll;markReviewSelection();
    }
    q('[data-jobs]').innerHTML=(job?row('按日生成',label(job.status),'',job.currentDate||'')+(job.results||[]).map(x=>row(x.date,label(x.status),'',x.error||'')).join(''):'')+jobs.map(j=>row('补生成 · '+j.date,label(j.status),'',j.error||'')).join('')||row('暂无任务');
    q('[data-task=stop]').disabled=!['queued','running'].includes(job?.status);
  }
  const flow=manualTasks(m.id,window.MemoryHTTPRoutes.generate,signal,render,notice,{later:(fn,ms)=>setTimeout(fn,ms),cancel:id=>clearTimeout(id)});
  function clips(rows){
    const box=q('[data-clip]');chosen.clear();
    box.innerHTML=block(clipDate+' · 只追加',`<label class="pref-field">筛选<input type="search" placeholder="搜索对话"></label><div data-rows style="max-height:40vh;overflow:auto"></div><label class="pref-field">补充要求<input data-instruction maxlength="2000" placeholder="可选"></label>`+btn('targeted','补生成所选片段'),'同一时间戳的对话一并提交，可按 Shift 连选。');
    const list=q('[data-rows]'),field=box.querySelector('input');
    function draw(){
      let last=null;
      const filtered=rows.filter(r=>r.text.toLowerCase().includes(field.value.trim().toLowerCase()));
      list.innerHTML=filtered.map((r,i)=>`<label class="pref-field"><input type="checkbox" data-i="${i}" ${chosen.has(r.timestamp)?'checked':''}><span style="overflow-wrap:anywhere">${esc(new Date(r.timestamp).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai'}))} · ${r.role==='user'?'用户':'助手'}<br>${esc(r.text)}</span></label>`).join('')||row('没有匹配的对话');
      list.onclick=e=>{
        const node=e.target.closest('[data-i]');if(!node)return;
        const i=Number(node.dataset.i),a=e.shiftKey&&last!==null?last:i;
        for(const r of filtered.slice(Math.min(a,i),Math.max(a,i)+1))chosen[node.checked?'add':'delete'](r.timestamp);
        last=i;list.querySelectorAll('input').forEach((n,i)=>n.checked=chosen.has(filtered[i].timestamp));
      };
    }
    field.oninput=draw;draw();
  }
  function markReviewSelection(){
    for(const row of root.querySelectorAll('[data-review-row]')){
      const on=row.dataset.reviewRow===reviewDate;
      row.setAttribute('aria-pressed',String(on));
      const btn=row.querySelector('[data-review-day]');if(btn)btn.setAttribute('aria-pressed',String(on));
    }
    const label=q('[data-review-date]');if(label)label.textContent=reviewDate;
  }
  function reviewPager(){
    return reviewTotalPages>1?`<div class="ex-pages"><button type="button" data-review-page="${reviewPage-1}" ${reviewPage<=1?'disabled':''}>上一页</button><input aria-label="跳转摘要页码" value="${reviewPage}" type="number" min="1" max="${reviewTotalPages}" inputmode="numeric" data-review-page-input><span>/ ${reviewTotalPages}</span><button type="button" data-review-page="${reviewPage+1}" ${reviewPage>=reviewTotalPages?'disabled':''}>下一页</button></div>`:'';
  }
  function bindReview(host,date){
    window.SummaryCard.bind(host,{
      session:reviewSession,signal,
      findRow:id=>reviewRows.find(row=>String(row.id)===String(id)),
      rowMatches:()=>true,
      removeFromView:()=>{},
      isActive:()=>host.isConnected&&!signal.aborted&&reviewDate===date,
      openRetain:(row,save)=>window.SummaryRetain.openFormal(row,{memory:m,session:reviewSession,dates:[row.date],conversationLabel:r=>r.role==='user'?(m.userName||'用户'):(m.aiName||'助手'),save,signal}),
      onCalendar:()=>{},
      onMutated:()=>window.Strata?.invalidate?.(),
      onSnapshotRefresh:()=>{},
      onClick:(b)=>{
        if(b.hasAttribute('data-review-source')){MemoryShell.navigate('visual','daily',{date:b.dataset.reviewSource});return true}
        if(b.dataset.reviewPage){reviewPage=Number(b.dataset.reviewPage)||1;loadReview(date,reviewPage);return true}
        return false;
      },
      onChange:(t)=>{
        if(t.matches('[data-review-page-input]')){reviewPage=Number(t.value)||1;loadReview(date,reviewPage);return true}
        return false;
      },
      onKeydown:ev=>{if(ev.key==='Enter'&&ev.target.matches('[data-review-page-input]')){reviewPage=Number(ev.target.value)||1;loadReview(date,reviewPage);ev.preventDefault()}}
    });
  }
  async function loadReview(date,page=1){
    const host=q('[data-review]');if(!host||!date)return;
    const serial=++reviewSerial;reviewDate=date;reviewPage=page;
    host.onclick=null;host.innerHTML='<p class="sm-hint" role="status">正在读取摘要…</p>';
    const label=q('[data-review-date]');if(label)label.textContent=date;
    try{
      const result=await MemoryAPI.readPage(m,{kind:'summaries',date,page,order:'asc'},{signal});
      if(serial!==reviewSerial||signal.aborted||!host.isConnected||reviewDate!==date)return;
      if(!Array.isArray(result.rows))throw Error();
      reviewRows=result.rows;reviewPage=result.page;reviewTotal=result.total;reviewTotalPages=result.totalPages;
      reviewSession=MemoryExperienceService.open(m,reviewRows);
      const cards=reviewRows.map(row=>window.SummaryCard.card(row,{remote:true,trace:e=>`<button type="button" class="sm-link" data-review-source="${esc(e.date)}">查看当天对话 ›</button>`})).join('');
      host.innerHTML=`<div class="st-list-items">${cards||'<p class="st-empty">这一天没有摘要。</p>'}</div>`+reviewPager();
      bindReview(host,date);
      const target=q('[data-review-date]');if(target)target.textContent=`${date} · ${reviewTotal} 则`;
    }catch{
      if(serial===reviewSerial&&!signal.aborted&&host.isConnected){
        host.innerHTML='<p class="sm-hint" role="alert">摘要读取失败。<button type="button" data-review-retry>重试</button></p>';
      }
    }
  }
  function selectReview(date){
    if(!date)return;reviewDate=date;reviewPage=1;markReviewSelection();loadReview(date,1);
  }
  root.onclick=async e=>{
    const retry=e.target.closest('[data-review-retry]');
    if(retry){loadReview(reviewDate,reviewPage);return}
    const review=e.target.closest('[data-review-day]');
    if(review){selectReview(review.dataset.reviewDay);return}
    const dayRow=e.target.closest('[data-review-row]');
    if(dayRow&&!e.target.closest('input')&&!e.target.closest('label')){selectReview(dayRow.dataset.reviewRow);return}
    const button=e.target.closest('[data-task]');if(!button||root.inert)return;
    const op=button.dataset.task,dates=selection(),overwrite=op==='overwrite';
    if(!dates.length&&!['refresh','stop','targeted'].includes(op))return notice('请先选择日期');
    if(op==='clip'&&dates.length!==1)return notice('补生成一次选择一天');
    if(overwrite&&!confirm(`重新生成 ${dates.join('、')}？将覆盖这些日期的已有摘要，包括人工修改和隐藏记录。`))return;
    const anchors=overwrite&&confirm('同时移除所选日期的常驻锚点？取消则不授权移除，遇到锚点可能被阻止。');
    if(op==='flash-check'&&!confirm(`发送 ${dates[0]} 首段对话到 DeepSeek，调用一次 Flash 自检？`))return;
    if(op==='targeted'&&(!chosen.size||!confirm(`追加 ${clipDate} 的 ${chosen.size} 组对话摘要？同一时间戳下未匹配筛选的消息也会发送。`)))return;
    root.inert=true;notice('正在处理…');
    try{
      if(op==='refresh'){notice('');await flow.refresh();return}
      if(op==='clip'){clipDate=dates[0];q('[data-clip]').replaceChildren();const rows=await flow.load(clipDate);if(!signal.aborted){clips(rows);notice('');q('[data-clip]').scrollIntoView({block:'nearest'})}return}
      const result=await flow.submit(overwrite?'start':op,{mode:mode.value,dates:op==='targeted'?[clipDate]:dates,overwrite,anchors,selected:[...chosen],instruction:q('[data-instruction]')?.value});
      if(!signal.aborted){notice(result);toast(result)}
    }catch{notice('无法读取，请刷新任务')}finally{root.inert=false}
  };
  flow.refresh();
}

// 页面卸载、切换目标或修改参数立即撤销旧试算，不重放写请求。
function injectionStrategy(id,port,signal){
 let row,plan,busy=false,epoch=0;
 const invalidate=()=>{epoch++;plan=null};
 const matches=(a,b)=>a&&b&&['windowDays','toolPairs','summaryLimit','minImportance','watermark'].every(k=>a[k]===b[k]);
 async function read(bindingId=null){
  invalidate();row=null;const version=epoch;
  const data=await port(id,null,bindingId,signal);
  if(signal.aborted||version!==epoch||data.memoryId!==id||data.bindingId!==bindingId||!data.revision||!Array.isArray(data.bindings))throw Error('目标已变化，请刷新');
  row=data;return row;
 }
 async function act(action,bindingId,policy,page=1){
  if(busy||signal.aborted||!row||row.bindingId!==bindingId)throw Error('请重新读取窗口');
  const binding=row.bindings.find(b=>b.bindingId===bindingId),previous=plan;
  invalidate();const version=epoch;
  let input={action,bindingId,policy};
  if(action==='threshold')input={action:'save',bindingId,dshThreshold:policy};
  if(input.action==='save')input.revision=row.revision;
  else {
   if(!['queue','apply'].includes(binding?.mode))throw Error('当前窗口不支持此操作');
   if(action==='preview')input.page=page;
   else if(action==='execute'&&previous?.bindingId===bindingId&&matches(previous.policy,policy))input={...input,fingerprint:previous.fingerprint,confirmed:true};
   else throw Error('请重新预览');
  }
  busy=true;
  try{
   const result=await port(id,input,bindingId);
   if(signal.aborted||version!==epoch||result.memoryId!==id||result.bindingId!==bindingId)throw Error('目标已变化，请刷新');
   if(action==='preview'){
    if(result.mode!==binding.mode||!result.fingerprint||!matches(result.policy,policy)||!result.stats||page>1&&previous?.fingerprint!==result.fingerprint)throw Error('窗口已变化，请重新预览');
    plan=result;return result;
   }
   if(input.action==='save'){
    try{return await read(bindingId)}catch{throw Error('策略已保存，但回读失败，请刷新核对')}
   }
   return result;
  }finally{busy=false}
 }
 return {read,act,invalidate};
}
function memoryDelivery(id,port,signal,kind){
 let version=0,plan,busy=false;
 const invalidate=()=>{version++;plan=null};
 async function request(op,input){
  const v=version,result=await port(id,op,input,signal);
  if(signal.aborted||version!==v||result.memoryId!==id)throw Error('目标已变化');
  return result;
 }
 async function preview(settings){
  invalidate();const data=await request(kind==='pack'?'pack':'preview',{settings});
  if(!data.stats||!data.planHash||!Array.isArray(data.messages)||data.messages.some(m=>typeof m.content!=='string')||kind==='pack'&&data.stats.retainedMessages)throw Error('无法核实预览');
  plan={settings,planHash:data.planHash};return data;
 }
 async function save(){
  if(kind!=='gateway'||!plan||busy||signal.aborted)throw Error('请先预览');
  const input=plan;invalidate();busy=true;
  try{
   const result=await request('apply',input);
   if(!result.applied)throw Error('未能核实保存结果');
   try{return await request('status')}catch{throw Error('已提交，回读失败，请重新打开核对')}
  }finally{busy=false}
 }
 return {preview,invalidate,save,status:()=>request('status')};
}
function trimSession(id,port,signal,bindingId,policy){
 const {windowDays,toolPairs}=policy;
 let source,ready,busy=false,spent=false;
 const messages=new Set(),tools=new Set();
 async function run(input){
  if(spent||busy||signal.aborted)throw Error('请重新读取目标窗口');
  busy=true;
  try{
   const data=await port(id,input,signal);
   if(signal.aborted||data.bindingId!==bindingId)throw Error('窗口不一致');
   return data;
  }finally{busy=false}
 }
 async function list(page,toolPage){
  ready=null;const result=await run({binding:bindingId,windowDays,toolPairs,page,toolPage});
  if(!result.fingerprint||source&&source!==result.fingerprint){spent=true;throw Error('窗口已变化，请放弃选区并重新打开')}
  source=result.fingerprint;return result;
 }
 function choose(type,key,checked){ready=null;const set=type==='tools'?tools:messages;checked?set.add(key):set.delete(key)}
 const selected=()=>({bindingId,windowDays,toolPairs,excludedMessages:[...messages],excludedTools:[...tools]});
 async function preview(){
  ready=null;if(!source||!messages.size&&!tools.size)throw Error('请勾选要永久移除的内容');
  const result=await run({...selected(),action:'preview',fingerprint:source});
  if(!result.fingerprint||!result.stats)throw Error('裁剪预览不完整');
  ready=result.fingerprint;return result;
 }
 async function apply(){
  if(!ready)throw Error('请先预览裁剪影响');
  const input={...selected(),action:'apply',fingerprint:ready,confirmed:true};ready=null;
  try{return await run(input)}finally{spent=true}
 }
 return {list,choose,preview,apply,messages,tools};
}

const gatewayWrites=new Set();
function gatewayConsole(id,port,signal){
 let data=null,busy=false,secret=null,locked=true;
 signal.addEventListener('abort',()=>{secret=null},{once:true});
 const state=()=>({data,busy,secret,locked});
 async function read(){
  const value=await port(id,'status',undefined,signal);
  if(!Array.isArray(value?.connection?.endpoints)||!value.delivery)throw Error('网关状态格式不完整');
  if(!signal.aborted){data=value;locked=false}
 }
 async function act(action,input={}){
  if(signal.aborted||busy)return '';
  if(action!=='status'&&locked)return '请先刷新状态。';
  if(action!=='status'&&gatewayWrites.has(id))return '该记忆体仍有操作在处理，请稍后刷新状态。';
  busy=true;let acknowledged=false,writing=false;
  try{
   if(action==='status'){await read();return '状态已刷新。'}
   const {revision,endpoints}=data.connection;
   let payload;
   if(action==='create'&&input.label?.trim()&&['host','proxy'].includes(input.mode))payload={label:input.label.trim(),mode:input.mode,expectedRevision:revision};
   if(['toggle','rotate'].includes(action)&&input.confirmed){
    const row=endpoints.find(row=>row.id===input.endpointId);
    if(row)payload={endpointId:row.id,expectedRevision:revision,...(action==='toggle'?{enabled:!row.enabled}:{})};
   }
   if(action==='retry'&&input.confirmed&&Number(data.pendingTotal??data.delivery.pendingImports)>0)payload={};
   if(!payload)return '操作未提交，请检查输入。';
   locked=true;writing=true;gatewayWrites.add(id);
   const result=await port(id,action,payload);
   acknowledged=true;
   if(!signal.aborted&&['create','rotate'].includes(action)&&typeof result?.token==='string')secret=result.token;
   if(!signal.aborted)await read();
   if(action==='retry')return Number(data.pendingTotal??data.delivery.pendingImports)>0?'仍有待补录对话，请核对当前状态。':'已核对，目前没有待补录对话。';
   return '已更新。';
  }catch(error){
   locked=true;
   if(action==='status')return '读取网关状态失败，请刷新。';
   if(acknowledged)return '已受理，但刷新失败；请重新查询，不要重复提交。';
   if(error.unsubmitted||[400,401,403,404,409,422].includes(error.status))return '操作未完成，请刷新状态后核对。';
   return '提交结果未知，请先刷新核对，不要重复提交。';
  }finally{if(writing)gatewayWrites.delete(id);busy=false}
 }
 return {state,act,closeSecret:()=>{secret=null}};
}

function mountGatewayConsole(root,m,port,signal){
 const flow=gatewayConsole(m.id,port,signal),q=s=>root.querySelector(s);
 root.classList.add('gw-console');
 let draft='',mode='host';
 const btn=(action,text,disabled=false)=>`<button type="button" data-gw="${action}" ${disabled?'disabled':''}>${text}</button>`;
 function address(row,origin){
  try{const url=new URL(origin);if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return '';return `${url.origin}/adapter-gateway/openai-memory-gateway/${encodeURIComponent(row.id)}/${row.mode==='proxy'?'v1':'memory'}`;}catch{return ''}
 }
 function draw(message=''){
  if(signal.aborted)return;
  const {data,busy,secret,locked}=flow.state(),off=busy||locked;
  const rows=data?.connection.endpoints||[],receipt=data?.delivery.lastDelivery;
  const pending=Number(data?.pendingTotal??data?.delivery.pendingImports),unknown=Number(data?.uncertainCalls);
  const model=data?.models?.models?.find(row=>row.id===data.models.selectedModelId);
  const enabled=rows.filter(row=>row.enabled).length;
  const stamp=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('zh-CN'):'—';
  const received=receipt?`${esc(stamp(receipt.deliveredAt))}<small>${esc(receipt.modelName||'未记录模型')}${receipt.status==='imported'?` · 已录入 ${esc(stamp(receipt.importedAt))}`:' · 等待录入'}</small>`:'暂无记录';
  root.innerHTML=`<section class="gw-block">
   <div class="gw-top"><div class="gw-top-text"><span>当前记忆体</span><strong>${esc(m.label||m.id)}</strong></div>${btn('status','刷新状态',busy)}</div>
   <p class="gw-lead">接入聊天端请使用 Core 直连地址；其他设备需换成设备可达的 Core 地址，不要使用网页预览地址。</p>
   <p class="gw-status" role="status" aria-live="polite">${esc(message)}</p>
   ${secret?`<section class="gw-secret" aria-label="新接入密钥"><div class="gw-section-head"><h3>保存新接入密钥</h3><span>只显示一次</span></div><p>关闭后无法再次查看，请立即复制并填到聊天端配置中。</p><div class="gw-key-row"><input data-gw-key type="password" aria-label="新接入密钥" readonly value="${esc(secret)}" autocomplete="off"><button type="button" class="gw-primary" data-gw="copy-key" ${busy?'disabled':''}>复制密钥</button><button type="button" class="gw-quiet" data-gw="close-key" ${busy?'disabled':''}>关闭</button></div></section>`:''}
  </section>
  <section class="gw-block">
   <div class="gw-section-head"><h3>网关连接</h3>${data?`<span>${rows.length?`${enabled} 个启用 · ${rows.length} 个入口`:'暂无入口'}</span>`:''}</div>
   ${data?(rows.length?rows.map((row,i)=>{const url=address(row,data.coreOrigin);return `<article class="gw-card" data-gw-row="${i}">
    <div class="gw-card-top"><div class="gw-card-title"><h4>${esc(row.label)}</h4><p>${row.mode==='proxy'?`网关选模型 · ${esc(model?.label||'未配置模型')}。客户端使用 sm-claude。`:'聊天端选模型 · 使用宿主记忆协议。'}</p></div><span class="gw-pill ${row.enabled?'on':'off'}">${row.enabled?'已启用':'已停用'}</span></div>
    <div class="gw-address"><span class="gw-label">${row.mode==='proxy'?'API Base URL':'宿主协议地址'}</span><div class="gw-address-row"><input class="gw-url" readonly aria-label="接入地址" value="${esc(url)}" ${url?'':'placeholder="地址不可用"'}><button type="button" class="gw-copy" data-gw="copy" ${!url||off?'disabled':''}>复制</button></div></div>
    <p class="gw-tip">请求头 <code>X-Conversation-Id</code>：为每个聊天窗口设置独立、固定的标识。</p>
    <div class="gw-card-actions">${btn('toggle',row.enabled?'停用':'启用',off)}${btn('rotate','重新生成密钥',off)}</div>
    <div class="gw-confirm" data-gw-confirm></div>
   </article>`;}).join(''):'<div class="gw-empty">还没有连接入口。创建后把地址填到聊天端即可。</div>'):'<div class="gw-empty">尚未获取连接状态。</div>'}
  </section>
  <section class="gw-block">
   <div class="gw-section-head"><h3>对话回流</h3><span>补录只重试保存，不重新生成回复</span></div>
   <div class="gw-flow">
    <div class="gw-flow-main"><span class="gw-label">最近成功发送</span><strong>${received}</strong></div>
    <div class="gw-flow-stats"><div><span>待补录</span><b>${Number.isFinite(pending)?pending:'—'}</b></div><div><span>上游未确认</span><b>${Number.isFinite(unknown)?unknown:'—'}</b></div></div>
    ${data?.delivery.latest?.status==='failed'?'<p class="gw-warning">最近一次请求失败。当前接口未提供可展示的失败详情。</p>':''}
    ${unknown>0?'<p class="gw-warning">上游结果未确认，请先核对供应商记录。</p>':''}
    <div class="gw-flow-actions">${btn('retry','补录待保存对话',off||!(pending>0))}</div>
    <div class="gw-confirm" data-retry-confirm></div>
   </div>
  </section>
  ${data?`<section class="gw-create"><div class="gw-section-head"><h3>新建连接入口</h3><span>创建后生成一次性接入密钥</span></div><form class="gw-form">
   <label class="gw-field"><span>入口名称</span><input name="label" maxlength="80" required value="${esc(draft)}" ${off?'disabled':''}></label>
   <label class="gw-field"><span>模型来源</span><select name="mode" ${off?'disabled':''}><option value="host">聊天端选择</option><option value="proxy" ${mode==='proxy'?'selected':''}>网关选择</option></select></label>
   <div class="gw-form-foot"><span class="gw-tip">入口名称只用于本页区分不同聊天端。</span><button class="gw-primary" ${off?'disabled':''}>创建入口</button></div>
  </form></section>`:''}`;
  const form=q('form');if(form){form.oninput=()=>{draft=form.elements.label.value;mode=form.elements.mode.value};form.onsubmit=e=>{e.preventDefault();run('create',{label:draft,mode})}}
  root.onclick=async e=>{
   const target=e.target.closest('[data-gw]');if(!target||target.disabled)return;
   const action=target.dataset.gw,row=rows[Number(target.closest('[data-gw-row]')?.dataset.gwRow)];
   if(action==='status')return run(action);
   if(action==='close-key'){flow.closeSecret();draw();return}
   if(action==='copy'||action==='copy-key'){
    try{await navigator.clipboard.writeText(action==='copy-key'?secret:address(row,data.coreOrigin));if(!signal.aborted)q('[role=status]').textContent='已复制。'}catch{if(!signal.aborted){q('[role=status]').textContent='无法访问剪贴板，请手动复制。';if(action==='copy-key'){q('[data-gw-key]').type='text';q('[data-gw-key]').select()}}}return;
   }
   if(!['toggle','rotate','retry'].includes(action))return;
   const box=target.closest('[data-gw-row]')?.querySelector('[data-gw-confirm]')||q('[data-retry-confirm]');
   box.textContent=action==='rotate'?'重新生成后旧密钥立即失效。':action==='retry'?'确认补录？不会重新生成回复。':`确认${row.enabled?'停用':'启用'}此入口？`;
   for(const [label,handler] of [['确认',()=>run(action,{endpointId:row?.id,confirmed:true})],['取消',()=>{box.replaceChildren();target.focus()}]]){const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=handler;box.append(b)}box.querySelector('button').focus();
  };
 }
 async function run(action,input){const prior=flow.state().secret,task=flow.act(action,input);draw(action==='status'?'正在读取…':'正在提交…');const text=await task;if(action==='create'&&flow.state().secret&&flow.state().secret!==prior)draft='';draw(text)}
 run('status');
}

// 正式内容沿用原版概览、范围、预览与导出布局，正文只按文本展示。
function injectionRange(p,budget=false){
 return `<h3>注入范围</h3><div class="inj-group">
 <label>经历数量上限<input name="summaryLimit" type="number" min="0" max="100000" value="${Number(p.summaryLimit)}"></label>
 <label class="inj-level"><span>最低重要度<output>${Number(p.minImportance)||'不限'}</output></span><input name="minImportance" type="range" min="0" max="5" value="${Number(p.minImportance)}"></label>
 ${budget?`<label>字符预算<input name="characterBudget" type="number" min="0" max="2000000" value="${Number(p.characterBudget)}"></label>`:''}</div>`;
}
function overview(amount,unit,entries){
 return `<div class="inj-group"><div class="inj-count"><strong>${esc(amount)}</strong>${esc(unit)}</div><div class="inj-stats">${entries.map(([key,value])=>`<span>${esc(key)}<b>${esc(value??'—')}</b></span>`).join('')}</div></div>`;
}
function mountDelivery(root,m,kind,port,signal,{showManager=true}={}){
 const pack=kind==='pack',flow=memoryDelivery(m.id,port,signal,kind),q=s=>root.querySelector(s);

 let timer,text='',generation=0;
 signal.addEventListener('abort',()=>{clearTimeout(timer);flow.invalidate()},{once:true});
 function draw(settings){
  root.innerHTML='<h3>注入概览</h3><div data-overview></div>'+injectionRange(settings,true)+
   `<p>0 表示不限。优先保留规则与常驻经历。${pack?'记忆包不含聊天原话，包括锚点原文。':'仅影响网关后续请求，不修改绑定线程。'}</p>
   <div role="status"></div><div class="inj-actions"><button data-reset>恢复设置</button><button data-save>${pack?'更新预览':'保存网关策略'}</button></div>
   <h3>${pack?'预览与导出':'网关注入'}</h3><div class="inj-group"><details><summary>查看${pack?'记忆包':'注入'}内容</summary><pre tabindex="0"></pre></details>
   ${pack?'<button data-format="md">导出 Markdown<span>.md　›</span></button>':showManager?'<button type="button" class="pref-field" data-shell-action="workshop/gateway">管理网关连接与回流　›</button>':''}</div>`;
  const note=q('[role=status]'),save=q('[data-save]'),download=q('[data-format]');
  const fields=Array.from(root.querySelectorAll('input'));
  function clear(){
   generation++;clearTimeout(timer);flow.invalidate();text='';q('pre').textContent='';q('[data-overview]').replaceChildren();
   if(download)download.disabled=true;else save.disabled=true;
  }
  async function update(){
   clear();const serial=generation;
   if(fields.some(n=>!n.validity.valid)){note.textContent='请检查输入范围';return}
   note.textContent='正在读取…';
   try{
    const result=await flow.preview(Object.fromEntries(fields.map(n=>[n.name,Number(n.value)])));
    if(signal.aborted||serial!==generation)return;
    const s=result.stats;text=result.messages.map(msg=>msg.content).join('\n\n');
    q('[data-overview]').innerHTML=overview(s.characters.toLocaleString(),'字符',[['人格与规则',s.rules],['记忆经历',s.summaries],[pack?'其中常驻':'锚点原文',pack?s.protectedCount:s.retainedMessages]]);
    q('pre').textContent=text;note.textContent=text?'':'当前筛选无内容';
    if(download)download.disabled=!text;else save.disabled=false;
   }catch(e){if(!signal.aborted&&serial===generation)note.textContent=e.status===422?'请核对范围，预算需容纳保护项。':'预览失败，请核对服务及字符预算。'}
  }
  root.oninput=()=>{clear();q('output').textContent=Number(q('[name=minImportance]').value)||'不限';timer=setTimeout(update,350)};
  q('[data-reset]').onclick=()=>{for(const n of fields)n.value=settings[n.name];q('output').textContent=settings.minImportance||'不限';update()};
  if(pack){
   save.onclick=update;
   download.onclick=()=>{
    if(!text)return;
    const url=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download=String(m.label).replace(/[\\/:*?"<>|\x00-\x1f]/g,'_')+'-记忆包.md';
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
   };
  }else save.onclick=async()=>{
   root.inert=true;
   try{const result=await flow.save();if(!signal.aborted){draw(result.settings);toast('网关策略已保存，下次请求生效')}}
   catch(e){save.disabled=true;note.textContent=e.message+' '+(e.status===409?'策略已变化，请重新打开':'保存结果未核实，请重新读取，勿重复提交')}finally{root.inert=false}
  };
  update();
 }
 if(pack)draw({summaryLimit:200,minImportance:0,characterBudget:40000});
 else flow.status().then(data=>{if(!signal.aborted)draw(data.settings)}).catch(()=>{if(!signal.aborted)root.textContent='网关设置读取失败，请检查 Core 版本与权限。'});
}

function mountPermanentTrim(root,m,binding,port,signal){
 const session=trimSession(m.id,port,signal,binding.bindingId,binding.effective);
 const q=s=>root.querySelector(s),queued=binding.mode==='queue';
 const target=`${m.label} · ${binding.provider} · ${binding.bindingId}`;
 root.innerHTML=`<h3>永久裁剪 · ${esc(target)}</h3><p>按已保存策略读取。默认全部保留，仅勾选需要永久删除的对话或工具组。不同于普通重建，裁剪会改写线程和原文归档，不会重写已有摘要。重建备份不包含删除的内容，无法用它撤销裁剪。</p><div data-lines></div><div role="status"></div><div class="inj-actions"><button data-save disabled>预览裁剪影响</button></div><div data-impact></div>`;
 const note=q('[role=status]'),preview=q('[data-save]'),impact=q('[data-impact]');
 let page=1,toolPage=1;
 function update(){
  impact.replaceChildren();const count=session.messages.size+session.tools.size;
  note.textContent=`选中 ${session.messages.size} 条对话、${session.tools.size} 组工具`;preview.disabled=!count;
 }
 function section(data,type){
  const tools=type==='tools',set=tools?session.tools:session.messages;
  return `<h3>${tools?'工具组':'对话原文'} · ${Number(data.total)}</h3><div class="inj-group">`+data.rows.map((r,i)=>`<label class="trim-line"><input type="checkbox" data-type="${type}" data-index="${i}" ${set.has(r.id)?'checked':''}><span>${esc(r.timestamp||'')} · ${esc(tools?r.name:r.role==='user'?'用户':'助手')}<br>${esc(r.context||'')}${tools?'<br>'+esc(r.output||''):''}</span></label>`).join('')+(data.totalPages>1?`<div class="inj-actions"><button data-step="-1" data-list="${type}" ${data.page===1?'disabled':''}>上一页</button>${Number(data.page)} / ${Number(data.totalPages)}<button data-step="1" data-list="${type}" ${data.page===data.totalPages?'disabled':''}>下一页</button></div>`:'')+'</div>';
 }
 async function load(){
  root.inert=true;impact.replaceChildren();
  try{
   const data=await session.list(page,toolPage);if(signal.aborted)return;
   q('[data-lines]').innerHTML=section(data.items,'items')+section(data.tools,'tools');
   q('[data-lines]').onchange=e=>{const {type,index}=e.target.dataset;session.choose(type,data[type].rows[index].id,e.target.checked);update()};
   q('[data-lines]').onclick=e=>{const {step,list}=e.target.dataset;if(!step)return;if(list==='tools')toolPage+=Number(step);else page+=Number(step);load()};update();
  }catch{note.textContent='无法核实窗口或选区，请重新打开。';q('[data-lines]').replaceChildren();preview.disabled=true}finally{root.inert=false}
 }
 preview.onclick=async()=>{
  root.inert=true;impact.replaceChildren();
  try{
   const result=await session.preview();if(signal.aborted)return;
   impact.innerHTML=`<h3>核对影响</h3><p>${esc(target)} · 裁剪后预计 ${Number(result.stats.estimatedOutputBytes).toLocaleString()} 字节。${queued?'确认后仅加入 Claude 安全队列。':'执行后请立即完整重启 Codex。'}</p><button data-cut>确认永久裁剪…</button>`;
   q('[data-cut]').onclick=async()=>{
    if(!confirm(`永久移除 ${target} 中选中的 ${session.messages.size} 条对话和 ${session.tools.size} 组工具？线程和归档都将受影响。`))return;
    if(prompt('最后确认：请输入「永久裁剪」')!=='永久裁剪')return;
    root.inert=true;impact.replaceChildren();preview.disabled=true;
    try{
     const r=await session.apply();
     note.textContent=r.status==='queued'&&r.queued?'已排队，尚未裁剪。':r.status==='restart_required'&&r.backupVerified?'已裁剪，裁剪后的重建备份已核实。请立即完整重启 Codex。':'写后结果未核实，请检查备份，勿重复执行。';
    }catch{note.textContent='裁剪结果未核实，请重新读取，勿重复执行。'}finally{q('[data-lines]').replaceChildren();root.inert=false}
   };
  }catch{note.textContent='裁剪预览失败，请重新读取目标。'}finally{root.inert=false}
 };
 load();
}

// 页面只记目标和用途；正式参数始终从当前记忆体读取。
const injectionTargets=new Map();
function mountStrategy(el,m,block,signal,k,back,ports){
 const context=k==='context',tabs=k==='injection';
 const target=injectionTargets.get(m.id)||{};injectionTargets.set(m.id,target);
 const root=document.createElement('section');root.className='inj-page';
 if(tabs){
  el.replaceChildren(root);
  root.innerHTML='<header><button aria-label="返回" data-back>‹</button><h2>记忆注入</h2></header><div class="inj-tabs"><button data-kind="pack">记忆包</button><button data-kind="thread">绑定线程</button><button data-kind="gateway">聊天网关</button></div>';
  root.querySelector('[data-back]').onclick=back;explain(el,k);
 }else{el.append(root);if(context)explain(el,k)}
 const panel=document.createElement('div');root.append(panel);
 let life;
 signal.addEventListener('abort',()=>life?.abort(),{once:true});
 function open(kind){
  life?.abort();life=new AbortController();const body=document.createElement('div');panel.replaceChildren(body);
  root.querySelectorAll('[data-kind]').forEach(n=>n.setAttribute('aria-pressed',String(kind===n.dataset.kind)));
  if(kind==='gateway'&&!tabs){
   const connection=document.createElement('div'),injection=document.createElement('div');body.append(connection,injection);
   if(ports.gatewayConsole)mountGatewayConsole(connection,m,ports.gatewayConsole,life.signal);
   else connection.textContent='当前服务未提供网关连接与回流管理。';
   mountDelivery(injection,m,kind,ports.delivery,life.signal,{showManager:false});
  }else if(kind==='pack'||kind==='gateway')mountDelivery(body,m,kind,ports.delivery,life.signal);
  else mountBinding(body,m,block,life.signal,k,target,ports);
 }
 root.querySelectorAll('[data-kind]').forEach(n=>n.onclick=()=>{target.kind=n.dataset.kind;open(target.kind)});
 open(tabs?target.kind||'pack':k==='gateway'?'gateway':'thread');
}
function mountBinding(root,m,block,signal,k,target,ports){
 const flow=injectionStrategy(m.id,ports.strategy,signal),context=k==='context',trim=k==='trim';
 const q=s=>root.querySelector(s),time=t=>t?new Date(t).toLocaleString('zh-CN',{hour12:false}):'暂无记录';
 const number=n=>Number.isFinite(n)?n.toLocaleString():'—';
 let bindingId=null,selection;
 function select(data){
  const list=data.bindings;
  const picker=`<label class="pref-field"><span>目标窗口</span><select data-target>${context||trim?'<option value="">请选择窗口</option>':'<option value="">记忆体默认策略</option>'}${list.map(b=>`<option value="${esc(b.bindingId)}" ${bindingId===b.bindingId?'selected':''}>${esc(b.provider+' · '+b.bindingId.slice(-8)+(b.bindingId===data.primaryBindingId?' · 主':''))}</option>`).join('')}</select></label>`;
  root.innerHTML=block('目标窗口',picker+(!list.length?row('接入与绑定','尚无窗口','workshop/access'):''))+'<div data-body></div><p role="status" aria-live="polite"></p>';
  q('[data-target]').onchange=e=>{target.binding=e.target.value||null;load(target.binding)};
 }
 async function load(id){
  root.inert=true;root.innerHTML='<p>正在读取窗口…</p>';
  try{
   let data=await flow.read(id||null);
   if(id===undefined&&(context||trim)&&data.primaryBindingId)data=await flow.read(data.primaryBindingId);
   if(signal.aborted)return;
   bindingId=data.bindingId;selection=data.bindings.find(b=>b.bindingId===bindingId);select(data);
   if(context)contextBody(data);
   else if(trim){if(selection?.enabled&&['queue','apply'].includes(selection.mode))mountPermanentTrim(q('[data-body]'),m,selection,ports.trim,signal);else q('[data-body]').textContent='请选择已启用的 Claude 或 Codex 窗口。'}
   else threadBody(data);
  }catch{if(!signal.aborted){root.innerHTML='<p>无法核实目标窗口或策略。</p><button>重新读取窗口列表</button>';root.querySelector('button').onclick=()=>{target.binding=null;load(null)}}}
  finally{root.inert=false}
 }
 function jump(sub){target.binding=bindingId;target.kind='thread';navigate('workshop',sub)}
 function contextBody(data){
  if(!selection)return;
  const {usage:u,lastCompleted:l,dshThreshold:d}=data,p=selection.effective;
  const field=(key,value)=>`<div class="pref-field"><span>${esc(key)}</span><small>${esc(value)}</small></div>`;
  q('[data-body]').innerHTML=block('当前上下文',field('已使用',u?number(u.inputTokens)+' tokens':'暂无上报')+field('窗口容量',u?.contextWindow?number(u.contextWindow)+' tokens':'未知')+field('占用比例',u?.percent!=null?u.percent+'%':'—')+field('更新时间',time(u?.updatedAt||u?.observedAt)),data.suggestion)+
   (d?block('DSH 自动重建',`<label class="pref-field"><span>达到阈值时重建</span><input type="checkbox" role="switch" data-enable ${d.thresholdRebuildEnabled?'checked':''}></label><label class="pref-field"><span>阈值 · tokens</span><input type="number" min="1000" max="100000000" required data-threshold value="${Number(d.thresholdTokens)}"></label><button class="pref-field" data-save-limit>保存阈值</button>`,'同一记忆体的 DSH 窗口共享。需宿主安装支持阈值的重建插件才会触发。'):'')+
   block('上次重建',l?field('完成时间',time(l.completedAt))+field('近期原话 / 常驻原文',number(l.recentMessages)+' / '+number(l.retainedMessages))+field('经历 / 规则',number(l.injectedFeelings)+' / '+number(l.injectedRules))+field('原文件 → 重建后',number(l.originalBytes)+' → '+number(l.contextBytes)+' 字节'):field('成功记录','暂无'))+
   block('窗口维护',`<button class="pref-field" data-adjust>调整注入策略　›</button>`+(['apply','queue'].includes(selection.mode)?'<button class="pref-field" data-rebuild>预览并重建　›</button>':'')+row('检查与修复','','workshop/repair'),`${selection.override?'窗口独立策略':'继承默认策略'} · ${p.windowDays} 个活跃日 · ${p.toolPairs} 组工具`);
  q('[data-adjust]').onclick=()=>jump('injection');if(q('[data-rebuild]'))q('[data-rebuild]').onclick=()=>jump('rebuild');
  if(d)q('[data-save-limit]').onclick=()=>{const n=q('[data-threshold]');if(n.reportValidity())act('threshold',{thresholdRebuildEnabled:q('[data-enable]').checked,thresholdTokens:n.valueAsNumber})};
 }
 function threadBody(data){
  const p=selection?.effective||data.defaults,canRun=selection?.enabled&&['apply','queue'].includes(selection.mode);
  q('[data-body]').innerHTML=(selection?`<p>${selection.override?'此窗口单独设置':'继承记忆体默认策略'} · ${esc(data.suggestion)}</p>`:'<p>默认策略适用于未单独设置的窗口。选择具体窗口后可预览。</p>')+
   injectionRange(p)+`<h3>近期原话</h3><div class="inj-group"><label>保留活跃日<input name="windowDays" type="number" required min="1" max="3650" value="${p.windowDays}"></label><label>保留工具组<input name="toolPairs" type="number" min="0" max="10000" required value="${p.toolPairs}"></label><label class="pref-field"><span>水位线模式</span><input name="watermark" type="checkbox" role="switch" ${p.watermark?'checked':''}></label></div>
   <p>经历上限 0 表示不限。活跃日跳过空白日期，原文锚点沿用经历里的常驻设置。保存不执行重建。</p>
   <div class="inj-actions">${selection?.override?'<button data-inherit>恢复继承</button>':''}<button data-save data-save-policy>${selection?'保存窗口策略':'保存默认策略'}</button></div>
   ${canRun?'<h3>预览与操作</h3><div class="inj-group"><button data-format data-plan>预览重建内容<span>›</span></button><button data-format data-trim>永久裁剪…<span>›</span></button></div>':''}<div data-plan-result></div>`;
  const panel=q('[data-body]');
  panel.oninput=()=>{flow.invalidate();q('output').textContent=Number(q('[name=minImportance]').value)||'不限';q('[data-plan-result]').replaceChildren();q('[role=status]').textContent='尚未保存'};
  if(data.readOnly){panel.querySelectorAll('button,input').forEach(n=>n.disabled=true);return}
  const collect=action=>{const values={};for(const n of panel.querySelectorAll('input')){if(!n.reportValidity())return;values[n.name]=n.type==='checkbox'?n.checked:Number(n.value)}act(action,values)};
  q('[data-save]').onclick=()=>collect('save');
  if(q('[data-inherit]'))q('[data-inherit]').onclick=()=>{if(confirm('清除此窗口的独立策略，恢复继承？'))act('save',null)};
  if(canRun){q('[data-plan]').onclick=()=>collect('preview');q('[data-trim]').onclick=()=>jump('trim')}
 }
 function showPlan(result,p){
  const {stats:s,originals:o}=result;
  const box=q('[data-plan-result]');
  box.innerHTML='<h3>预计重建后</h3>'+overview(number(s.estimatedOutputBytes),'字节',[['人格与规则',s.injectedRules],['记忆经历',s.memoryFeelings],['工具组',s.toolPairs]])+
   `<h3>将保留的原话 · ${number(o?.total)} 条</h3><p>${esc(o?.activeDates?.join('、')||'')}</p><div class="inj-group"><pre tabindex="0"></pre></div>`+
   (o?.total>o.pageSize?`<div class="inj-actions"><button data-prev ${o.page<=1?'disabled':''}>上一页</button>${o.page} / ${Math.ceil(o.total/o.pageSize)}<button data-next ${o.page*o.pageSize>=o.total?'disabled':''}>下一页</button></div>`:'')+
   `<div class="inj-actions"><button data-save data-execute>${result.mode==='queue'?'加入重建队列…':'执行重建…'}</button></div>`;
  box.querySelector('pre').textContent=o?.items.map(x=>`${x.source==='retain'?'常驻':'近期'} · ${x.role==='user'?'用户':'助手'} · ${x.timestamp}\n${x.text}${x.truncated?'…（已截断）':''}`).join('\n\n')||'无原话';
  if(q('[data-prev]')){q('[data-prev]').onclick=()=>act('preview',p,o.page-1);q('[data-next]').onclick=()=>act('preview',p,o.page+1)}
  q('[data-execute]').onclick=()=>{if(confirm(`${m.label} · ${selection.provider} · ${bindingId}\n`+(result.mode==='queue'?'加入 Claude 安全队列？尚不会立即生效。':'确认应用重建？完成后须立即完整重启 Codex。')))act('execute',p)};
 }
 async function act(action,p,page){
  root.inert=true;const note=t=>{q('[role=status]').textContent=t};note('正在核对…');
  q('[data-plan-result]')?.replaceChildren();
  try{
   const result=await flow.act(action,bindingId,p,page);if(signal.aborted)return;
   if(action==='preview'){showPlan(result,p);note('只读预览，尚未重建')}
   else if(action==='execute')note(({queued:'已排队，尚未生效',restart_required:'已应用，请立即完整重启 Codex',check_failed:'写后检查失败，请核对备份，勿重复执行',pending_replace:'等待替换，请勿重复执行'})[result.status]||'结果未知，请核实，不要重复执行');
   else{selection=result.bindings.find(b=>b.bindingId===bindingId);if(context)contextBody(result);else threadBody(result);note(context?'已保存阈值设置':'已保存策略，尚未重建')}
  }catch(e){if(!signal.aborted)note(action==='preview'||e.unsubmitted?'未执行，请核对目标或重新读取。':'结果未核实，请刷新核对，勿重复提交。')}
  finally{root.inert=false}
 }
 load(target.binding);
}

function dailySchedule(id,port,signal){
  const approve='con'+'firm';
 let state,busy=false;
  async function run(action,time){
    if(busy||signal.aborted)return;
    busy=true;let applied=false;
    try{
      if(action){
        if(!state||!['set',approve].includes(action)||action===approve&&(!state.enabled||!state.needsConfirmation))return {message:'请刷新计划后确认'};
        if(action==='set'&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))return {message:'请填写有效时间'};
        const version=state.version;state=null;
        const result=await port(id,{action,version,...(action==='set'?{time}:{})});
        if(result.memoryId!==id||!result.version)throw Error();
        applied=true;
      }
      const row=await port(id,null,signal);
      if(row.memoryId!==id||!row.version||row.timezone!=='Asia/Shanghai'||!Array.isArray(row.lateDates)||!row.time)throw Error();
      state=row;
      const message=!action?'':action===approve?(row.needsConfirmation?'仍有积压，请核实':'已确认补齐，等待后台执行'):row.time===time?'已保存生成时间':'计划已变化，请核对';
      return {row,message};
    }catch(e){state=null;return {message:applied?'已提交，回读失败，请刷新':!action?'计划读取失败，请刷新':e.status===409?'计划已更新，请刷新':e.unsubmitted?'计划被拒绝，请刷新':'保存结果未知，请刷新核实'}}
    finally{busy=false}
  }
  return {run};
}

function mountSchedule(host,memory,block,signal){
 const panel=document.createElement('section');host.append(panel);
 const flow=dailySchedule(memory.id,window.MemoryHTTPRoutes.schedule,signal);
 const local=t=>new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
 const q=s=>panel.querySelector(s);
 panel.innerHTML='<div data-clock></div><p role="status" class="shell-note"></p>';
 async function refresh(action){
   if(panel.inert)return;
   panel.inert=true;
   const result=await flow.run(action,q('input')?.value);
   panel.inert=false;if(signal.aborted||!result)return;
   q('[role=status]').textContent=result.message;
   const r=result.row;if(!r)return;
   const next=!r.enabled?'自动生成未开启':r.needsConfirmation?'等待确认':local(r.nextRunAt);
   const last=r.lastRun;
   q('[data-clock]').innerHTML=block('每日生成 · 北京时间',`<label class="pref-field">开始时间<input type="time" value="${esc(r.time)}" required></label>`+
     row('下次执行',next)+row('最近一次',last?(last.status==='completed'?`新增 ${last.count} 则`:'失败，等待重试'):'暂无记录','',last?local(last.at):'')+
     (r.pendingDays?row('待补齐',`${r.pendingDays} 天`):'')+
     (r.needsConfirmation&&r.enabled?'<button class="pref-field" data-catchup>确认补齐积压日期…</button>':'')+
     '<button class="pref-field" data-save-clock>保存时间</button>', '最近 24 小时的新增对话按北京时间自然日归档。漏跑超过 3 天时，先等你确认。')+
     (r.lateDates.length?block('迟到的历史对话',row('手动补生成','','workshop/manual',r.lateDates.join('、')),'不会自动改写历史摘要。'):'');
   q('[data-save-clock]').onclick=()=>refresh('set');
   if(q('[data-catchup]'))q('[data-catchup]').onclick=()=>{if(confirm(`确认补齐「${memory.label}」积压的 ${r.pendingDays} 天？后台将调用模型，可能产生费用。`))refresh('confirm')};
 }
 return {refresh};
}

function mountAutomation(host,memory,block,signal){
 const flow=entry.automation(memory);
 const fields=[['archive','自动同步对话'],['miner','自动生成摘要'],['compression','自动压缩']];
 const state=w=>{
   if(w.running)return w.enabled&&w.status!=='stopping'?'运行中':'正在停止';
   if(w.status==='stopped')return '未运行';
   if(w.status==='error')return '启动异常';
   if(w.status==='stale')return '进程已停止';
   return w.enabled?'未运行 · 等待启动':'未运行';
 };
 const line=(title,value)=>`<div class="pref-field"><span>${esc(title)}</span><small>${esc(value)}</small></div>`;
 const controls=()=>'<button type="button" class="pref-field" data-refresh>刷新状态</button>';
 const current=()=>!signal.aborted&&host.isConnected;
 let timer,loading=false,last='',warning='';
 function render(data){
   let body='';
   if(memory){
     const options=fields.map(([key,title])=>`<label class="pref-field"><span>${title}</span><input type="checkbox" role="switch" data-module="${key}" ${data.modules[key]?'checked':''} ${data.readOnly?'disabled':''}></label>`).join('');
     body=block(memory.label,options,flow.snapshot?'快照仅展示设置，不会运行后台任务。':data.readOnly?'此记忆体的设置仅供查看。':'修改后自动保存，只影响当前记忆体。');
     if(!flow.snapshot)body+=block('运行状态',line('Worker',state(data))+controls(),data.enabled&&!data.running?'任务已启用，但后台进程尚未运行。可在「我的 → 后台服务」查看全局状态。':'');
   }else if(flow.snapshot){body=block('后台服务',line('Supervisor','快照不提供运行状态'))}
   else{
     const count=data.workers.filter(w=>w.running).length;
     body=block('全局服务',line('Supervisor',data.supervisor.running?'运行中':'未运行')+line('Worker',`${count} 个运行中`)+controls(),'有后台任务需要运行时，系统会按需启动 Supervisor。')+
       block('各记忆体的 Worker',data.workers.map(w=>line(w.label||w.memoryId,state(w))).join('')||line('暂无记忆体',''));
   }
   return body;
 }
 async function update(change,automatic=false){
   if(loading||!current())return;
   loading=true;clearTimeout(timer);
   const panel=host.querySelector('[data-panel]'),status=host.querySelector('[role=status]');
   if(!automatic){
     warning='';status.textContent=change?'正在保存并核对…':'正在读取状态…';
     for(const node of panel.querySelectorAll('input,button'))node.disabled=true;
   }
   try{
     const result=await flow.run(signal,change);if(!current()||!result)return;
     if(result.warning)warning=result.message;
     if(automatic&&result.data?.running)warning='';
      if(!automatic&&schedule)schedule.refresh();
     const html=render(result.data);
     if(!automatic||last!==html){panel.innerHTML=html;last=html}
     status.textContent=warning||result.message;
   }catch(e){
     if(current()){last='';panel.innerHTML=block('状态未知',controls());warning=e.message;status.textContent=warning}
   }finally{
     loading=false;
     if(current()&&!flow.snapshot&&!document.hidden&&last)timer=setTimeout(()=>update(null,true),5000);
   }
 }
 host.innerHTML='<div data-panel></div><p class="shell-note" role="status"></p>';
 const schedule=memory&&!flow.snapshot&&window.MemoryHTTPRoutes?.schedule?mountSchedule(host,memory,block,signal):null;
 host.onchange=e=>{
   if(!e.target.dataset.module)return;
   const enabled=e.target.checked;e.target.checked=!enabled;
   if(!loading)update({module:e.target.dataset.module,enabled});
   else host.querySelector('[role=status]').textContent='正在刷新，请稍后再试。';
 };
 host.onclick=e=>{if(e.target.closest('[data-refresh]'))update()};
 document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if(!document.hidden&&!flow.snapshot)update(null,true)},{signal});
 signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});update();
}

function acceptCatalog({rows,removed,message},version){
 memories=rows;
 if(removed){
   delete saved.edits?.[removed];
   if(saved.currentId===removed)saved.currentId=null;
   try{MemoryStore.removeItem(prefKey(removed));MemoryStore.removeItem(MemoryStore.keys(removed).injection)}catch{toast('未能清除本机偏好')}
   persist();
 }
 reloadMemoryEdits();
 if(version===viewVersion){history.replaceState(null,'',url(saved.currentId,'me','memories'));apply();toast(message)}
}
function createDialog(){let dialog=$('#create-memory-dialog');if(!dialog){dialog=document.createElement('dialog');dialog.id='create-memory-dialog';dialog.className='shell-dialog';document.body.append(dialog)}dialog.innerHTML='<form id="create-memory-form"><h2>新建记忆体</h2><div class="shell-fields"><label class="shell-field">名称<input name="label" maxlength="40" required autocomplete="off"></label><label class="shell-field">场景<select name="scenario"><option value="accompany">情感陪伴</option><option value="coding">编程日志</option><option value="study">学习</option></select></label></div><p class="shell-note">先创建浏览器草稿，不会写入正式 Stone Memory。</p><div class="shell-dialog-actions"><button type="button" class="shell-action" data-close-dialog>取消</button><button class="shell-save">创建草稿</button></div></form>';dialog.showModal();dialog.querySelector('input').focus()}
function reloadMemoryEdits(){memories=memories.map(m=>({...m,...(saved.edits?.[m.id]||{})}));active=memories.find(m=>m.id===active?.id)||active}
async function uploadAvatar(file){if(!file)return;if(!/^image\/(png|jpeg|webp)$/.test(file.type)){toast('请选择 PNG、JPEG 或 WebP');return}if(file.size>12*1024*1024){toast('图片请小于 12 MB');return}const id=active?.id;if(!id)return;try{const bitmap=await createImageBitmap(file);const canvas=document.createElement('canvas');canvas.width=canvas.height=160;const s=Math.min(bitmap.width,bitmap.height);canvas.getContext('2d').drawImage(bitmap,(bitmap.width-s)/2,(bitmap.height-s)/2,s,s,0,0,160,160);bitmap.close();saved.edits??={};saved.edits[id]??={};saved.edits[id].avatar=canvas.toDataURL('image/webp',.85);if(persist()&&active?.id===id){reloadMemoryEdits();apply();toast('头像已保存在本浏览器')}}catch(_){toast('图片无法读取')}}
function bind(){document.addEventListener('click',e=>{const b=e.target.closest('button,[data-shell-action]');if(!b)return;if(b.closest('.nav')&&b.dataset.go){e.preventDefault();e.stopImmediatePropagation();navigate(b.dataset.go);return}if(b.dataset.configureLibrary){libraryDialog('configure',memories.find(x=>x.id===b.dataset.configureLibrary));return}if(b.dataset.selectMemory){selectMemory(b.dataset.selectMemory);return}if(b.hasAttribute('data-create-memory')){entry.create(createDialog,libraryDialog);return}if(b.hasAttribute('data-close-dialog')){b.closest('dialog').close();return}if(b.dataset.eventDate){navigate('visual','daily',{date:b.dataset.eventDate});return}const a=b.dataset.shellAction;if(!a)return;if(a==='unavailable'){toast('此操作尚未接入正式接口');return}if(a==='retry'){apply();return}if(a==='remove-avatar'){if(saved.edits?.[active.id])delete saved.edits[active.id].avatar;persist();reloadMemoryEdits();apply();return}if(a==='remove-library'){libraryDialog('remove',active);return}if(a==='delete-draft'){if(!confirm('删除此浏览器草稿？'))return;saved.created=(saved.created||[]).filter(m=>m.id!==active.id);memories=memories.filter(m=>m.id!==active.id);delete saved.edits?.[active.id];try{MemoryStore.removeItem(prefKey(active.id));MemoryStore.removeItem(MemoryStore.keys(active.id).injection)}catch{}saved.currentId=null;active=null;persist();navigate('home');return}const [page,sub='']=a.split('/');navigate(page,sub);},true);
document.addEventListener('change',e=>{if(e.target.id==='memory-avatar-file')uploadAvatar(e.target.files[0]);if(e.target.matches('[data-ui-set],[data-wallpaper-set]'))persist()});
document.addEventListener('submit',e=>{if(e.target.id==='create-memory-form'){e.preventDefault();const v=Object.fromEntries(new FormData(e.target));if(!v.label.trim())return;const m={id:'draft-'+(crypto.randomUUID?.()||crypto.getRandomValues(new Uint32Array(4)).join('-')),label:v.label.trim(),scenario:v.scenario,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),local:true,bindings:[],health:{state:'draft'},counts:{messages:0,summaries:0,notes:0,dreams:0}};saved.created??=[];saved.created.push(m);memories.push(m);persist();e.target.closest('dialog').close();selectMemory(m.id)}});
bindRouter();
}
async function init(){
 const top=$('.page[data-page=home] .shell-empty');
 top.textContent='正在读取记忆体…';
 try{
   const manifest=await MemoryAPI.listMemories();snapshotAt=manifest.snapshotAt;
   memories=entry.catalog(manifest,saved);reloadMemoryEdits();
   if(!saved.currentId)saved.currentId=manifest.defaultMemoryId;
   if(!location.hash&&entry.start)history.replaceState(null,'',entry.start);
   bind();ready=true;top.remove();apply();
 }catch(error){
   top.textContent=error.message+' · ';
   const retry=document.createElement('button');retry.className='shell-action';retry.textContent='重试';
   retry.onclick=()=>location.reload();top.append(retry);
 }
}
return {init,current,route,navigate,toast,activityChart,transition,silent};
})(MemoryEntry);
window.MemoryShell.init();
