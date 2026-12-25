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
// @include router.js
// @include prompt-view.js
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
// @include library-view.js
// @include access-view.js
// @include window-view.js
// @include import-view.js
// @include workflows/manual.js
// @include manual-view.js
// @include workflows/strategy.js
// @include gateway-view.js
// @include delivery-view.js
// @include trim-view.js
// @include strategy-view.js
// @include workflows/schedule.js
// @include schedule-view.js
// @include automation-view.js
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
