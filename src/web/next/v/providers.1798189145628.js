// 只保存脱敏清单和固定目标；探测、保存与分配是三个独立意图。
function createProviderWorkflow(port,memoryId){
 let rows=[],busy=false,uncertain=false;
 const credentials=port.credentials;
 function safe(text){
   const value=String(text??'').trim();
   if(/(?:\bsk-[\w-]{10,}|\bbearer\s+|api[_-]?key\s*[:=]|[\x00-\x1f])/i.test(value))throw Error('名称和地址中不能包含密钥或控制字符。');
   return value;
 }
 async function list(){
   const next=await port.list();
   if(!Array.isArray(next))throw Error('无法读取服务商清单。');
   rows=next;uncertain=false;return rows;
 }
 function endpoint(p,input){
   const id=safe(input.id??p?.id),baseUrl=safe(input.baseUrl);
   if(!/^[a-zA-Z0-9._:-]+$/.test(id))throw Error('请填写服务商 ID，只使用英文、数字、点、横线、下划线或冒号。');
   if(p&&p.id!==id)throw Error('服务商 ID 已变化，请重新选择。');
   if(!p&&rows.some(x=>x.id===id))throw Error('此 ID 已存在，请从列表打开原配置。');
   if(!port.validAddress(baseUrl))throw Error('请填写有效的接口地址，不含账号、查询参数或片段。');
   const key=input.key?.trim();
   if(input.clearKey&&key)throw Error('不能同时填写和清除密钥。');
   if(p?.hasKey&&p.baseUrl!==baseUrl&&!key&&!input.clearKey)throw Error('地址已更改，请重新输入密钥或明确清除。');
   return {id,baseUrl,...(key?{key}:{})};
 }
 async function run(action,p,input={}){
   if(busy)throw Error('正在处理，请稍候。');
   if(uncertain)throw Error('请先刷新并核对清单。');
   if(p&&!rows.includes(p))throw Error('资料已更新，请重新选择。');
   busy=true;
   try{
     let payload;
     if(action==='models'||action==='test'){
       const request=endpoint(p,input);
       if(!credentials||input.clearKey||(!request.key&&!p?.hasKey))throw Error('请先填写 API Key。');
       if(action==='test'){
         request.model=safe(input.model);if(!request.model)throw Error('请先选择或填写模型。');
       }
       const result=await port.probe(action,request);
       if(action==='models'){
         if(!Array.isArray(result?.models)||!result.models.length)throw Error('未返回可选模型，可手动填写。');
         return [...new Set(result.models.map(safe).filter(Boolean))];
       }
       if(result?.ok!==true||!result.model)throw Error('未收到有效的模型回答。');
       return safe(result.model);
     }
     if(action==='assign'){
       if(!memoryId||!credentials||p&&(!p.hasKey||!p.model))throw Error('该模型暂不可用。');
       payload={memoryId,role:'miner',id:p?.id??null,model:p?.model,revision:p?.revision};
     }else if(action==='delete'){
       if(!p||p.uses.length||p.protectedCount)throw Error('该服务商仍有引用或使用情况不完整。');
       payload={id:p.id,revision:p.revision};
     }else if(action==='set'){
       const name=safe(input.name),model=safe(input.model);
       if(!name||rows.some(x=>x!==p&&x.name.normalize().toLowerCase()===name.normalize().toLowerCase()))throw Error('请填写不重复的服务商名称。');
       if(credentials&&!model)throw Error('请选择或填写实际使用的模型。');
       const models=input.models.map(m=>({id:m.id,name:safe(m.name)}));
       if(models.some(m=>!m.name)||new Set(models.map(m=>m.name)).size!==models.length)throw Error('模型名为空或重复。');
       if(model&&!models.some(m=>m.name===model))models.push({id:port.uid(),name:model});
       payload={...endpoint(p,input),name,models,model,revision:p?.revision??null,clearKey:!!input.clearKey};
     }else throw Error('不支持此操作。');
     try{
       const result=await port.write(action,payload);
       if(result?.applied!==true||result.id!==payload.id||(action==='assign'&&result.memoryId!==memoryId))throw Error();
     }catch(error){
       if(error.rejected||!credentials)throw error;
       uncertain=true;return {reload:true,message:'提交结果未知，请只刷新清单核对。'};
     }
     try{await list()}catch{uncertain=true;return {reload:true,message:'已保存，但清单读取失败，请只刷新清单。'}}
     return {rows,id:payload.id};
   }finally{busy=false}
 }
 return {list,run,credentials};
}

;
function snapshotProviderPort(){
  const storageKey=MemoryStore.providersKey;
  const roles={minerModel:'生成摘要',compactModel:'记忆整理',chatModel:'网关聊天'};
  function read(raw){
    const list=JSON.parse(raw??'[]'),seen=new Set();
    function valid(item){
      if(!item||typeof item.id!=='string'||!item.id||seen.has(item.id)||typeof item.name!=='string'||!item.name.trim())return false;
      seen.add(item.id);return true;
    }
    if(!Array.isArray(list)||!list.every(p=>valid(p)&&typeof p.baseUrl==='string'&&Array.isArray(p.models)&&p.models.every(valid)))throw Error('invalid providers');
    return list;
  }
  const choices=()=>{
    try{return read(MemoryStore.getItem(storageKey)).flatMap(p=>p.models.map(m=>({id:m.id,label:p.name+' · '+m.name})));}
    catch{return [];}
  };
  function usage(){
    const refs=[];let partial=false;
    for(const key of MemoryStore.settingsKeys()){
      try{
        const row=JSON.parse(MemoryStore.getItem(key));
        if(!row||typeof row!=='object'||Array.isArray(row))throw Error();
        for(const [field,role] of Object.entries(roles))if(row[field])refs.push({key,name:typeof row.name==='string'&&row.name.trim()||'未命名记忆体',role,id:row[field]});
      }catch{partial=true;}
    }
    return {refs,partial};
  }
  let version;
  return {choices,credentials:false,
    async list(){
      version=MemoryStore.getItem(storageKey);
      const {refs,partial}=usage();
      return read(version).map(p=>({...p,protectedCount:partial?1:0,uses:refs.filter(r=>p.models.some(m=>m.id===r.id))
        .map(r=>({memoryId:r.key,label:r.name,role:r.role,modelId:r.id}))}));
    },
    async write(action,input){
      if(MemoryStore.getItem(storageKey)!==version)throw Error('配置已变化，请刷新后重试。');
      const list=read(version),old=list.find(p=>p.id===input.id);
      const {partial,refs}=usage();
      const removed=old?.models.filter(m=>action==='delete'||!input.models.some(x=>x.id===m.id))||[];
      if((removed.length||action==='delete')&&(partial||refs.some(r=>removed.some(m=>m.id===r.id))))throw Error('无法删除正在使用的配置。');
      const item={id:input.id,name:input.name,baseUrl:input.baseUrl,models:input.models};
      const next=action==='delete'?list.filter(p=>p!==old):old?list.map(p=>p===old?item:p):[...list,item];
      MemoryStore.setItem(storageKey,JSON.stringify(next));return {applied:true,id:input.id};
    }
  };
}

;
function httpProviderPort(request){
 const messages={PROBE_INPUT:'请核对模型名和服务商 ID。',PROBE_URL:'请使用有效的 HTTPS 接口地址。',PROBE_KEY:'请重新输入此服务商的密钥。',PROBE_BLOCKED:'出于安全考虑，无法访问此地址。',PROBE_TIMEOUT:'上游响应超时。',PROBE_NETWORK:'无法连接服务商，请检查地址和网络。',PROBE_REDIRECT:'服务商返回重定向，请填写最终地址。',PROBE_AUTH:'认证失败，请检查密钥或权限。',PROBE_RATE:'请求受限，请检查余额或稍后再试。',PROBE_STATUS:'上游拒绝请求，请检查地址、模型及权限。',PROBE_SIZE:'上游返回内容过大。',PROBE_RESPONSE:'上游未返回有效结果。',CONFLICT:'资料或使用情况已变化，请返回并刷新。',INPUT:'请求被拒绝，请核对资料、密钥和使用情况。'};
 async function call(action,input){
   try{return await request(action,input)}catch(e){
     const rejected=[401,403,404,405,409,422].includes(e.status);
     const text=Object.hasOwn(messages,e.code)?messages[e.code]:rejected?'请求未获批准，请核对登录和服务状态。':'未能获取服务响应，请检查连接。';
     throw Object.assign(Error(text),{rejected});
   }
 }
 return {credentials:true,probe:call,choices:()=>[],
   async list(){
     const {profiles}=await call();
     return profiles.map(p=>({...p,models:p.models.map(name=>({name,id:name})),uses:p.uses.map(u=>({...u,role:'生成摘要',modelId:p.model}))}));
   },
   write:(action,input)=>call(action,action==='set'?{...input,models:input.models.map(m=>m.name)}:input)
 };
}
function providerPort(){
 const request=window.MemoryHTTPRoutes?.profileRequest;
 const port=request?httpProviderPort(request):snapshotProviderPort();
 port.uid=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
 port.validAddress=value=>{
   try{const url=new URL(value);return (port.credentials?url.protocol==='https:':/^https?:$/.test(url.protocol))&&!/[?#\s\\]/.test(value)&&!url.username&&!url.password}catch{return false}
 };
 return port;
}

;
(()=>{
  'use strict';
  const esc=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const action=(op,label,style='')=>`<button type="button" class="pv-action ${style}" data-pv="${op}">${label}</button>`;
  const row=(op,title,sub)=>`<button type="button" class="pv-row" data-pv="${op}"><span>${esc(title)}<small>${esc(sub)}</small></span><i aria-hidden="true">›</i></button>`;
  const field=(title,name,value,placeholder,max,required=true)=>`<label>${title}<input type="text" name="${name}" value="${esc(value)}" placeholder="${placeholder}" maxlength="${max}" ${required?'required':''} autocomplete="off" autocapitalize="off" spellcheck="false"></label>`;
  const group=body=>`<div class="pv-group">${body}</div>`;
  const source=providerPort();
  window.ProviderChoices=source.choices;
  window.ProviderPage=(host,{back,toast,memory}={})=>{
    const port=providerPort(),flow=createProviderWorkflow(port,memory?.id);
    const root=document.createElement('section');root.className='pv-page';host.replaceChildren(root);
    let list=[],p,mode,models=[],pending=false;
    const note=flow.credentials?'资料由正式服务保存。每份资料使用一个当前模型，应用到记忆体需单独确认。':'仅在当前浏览器保存服务商和模型，不收集密钥，未连接正式服务。';
    const show=(title,body)=>{root.innerHTML=`<header><button type="button" data-pv="back" aria-label="返回">‹</button><h1>${esc(title)}</h1></header>${body}<p role="alert"></p>`};
    const status=msg=>{root.querySelector('[role=status],[role=alert]').textContent=msg};
    const usage=()=>p?.uses.length?group(p.uses.map(u=>`<div class="pv-ref">${esc(u.label)}<small>${esc(u.role)} · ${esc(p.models.find(m=>m.id===u.modelId)?.name)}</small></div>`).join('')):'<p>暂无记忆体使用</p>';
    const warning=()=>p?.protectedCount?'<p>另有受保护或无法核对的引用，暂不能删除。</p>':'';
    const lock=on=>{pending=on;for(const node of root.querySelectorAll('input,button,select'))node.disabled=on};
    const reload=msg=>{mode='reload';show('API 配置',`<p>${esc(msg)}</p>`+group(action('refresh','刷新清单')))};
    async function load(){
      show('API 配置','<p>正在读取服务商…</p>');
      try{list=await flow.list();draw()}catch{reload('无法读取服务商资料，请检查登录和连接。')}
    }
    function draw(next='list',item){
      mode=next;p=item;
      if(next==='list'){
        show('API 配置',group(list.map((x,i)=>row('open:'+i,x.name,`${x.models.length} 个模型 · ${new Set(x.uses.map(u=>u.memoryId)).size} 个记忆体使用${flow.credentials?(x.hasKey?' · 已配置密钥':' · 未配置密钥'):''}`)).join('')+action('new','＋ 添加服务商'))+`<p>${note}</p>`);return;
      }
      if(next==='detail'){
        show(p.name,group(row('edit','服务商设置',p.baseUrl))+'<h2>可用模型</h2>'+group(p.models.map((m,i)=>row('model:'+i,m.name,p.model===m.name?'当前模型':`${p.uses.filter(u=>u.modelId===m.id).length} 项引用`)).join('')+action('add','＋ 手动添加模型')+(flow.credentials?action('edit','拉取模型列表 / 测试连接'):''))+'<h2>使用情况</h2>'+usage()+warning()+`<p>${note}</p>`);return;
      }
      models=(p?.models||[]).map(m=>({...m}));
      const official=flow.credentials;
      const base=field('服务商名称','provider',p?.name||'','例如 DeepSeek 官方',60)+
        (official?field('服务商 ID','id',p?.id||'','例如 deepseek',100):'')+
        field('接口地址','baseUrl',p?.baseUrl||'','https://api.example.com/v1',512)+
        (official?`<label>API Key · ${p?.hasKey?'已配置':'未配置'}<input type="password" name="key" autocomplete="new-password" placeholder="${p?.hasKey?'留空保留原密钥':'输入服务商密钥'}"></label>`+(p?.hasKey?'<label class="pv-clear"><input type="checkbox" name="clearKey">明确清除已保存的密钥</label>':''):'');
      const probe=official?group(action('models','拉取模型列表')+'<div data-models></div>'+field('当前模型 · 可手动填写','model',p?.model||'','上游完整模型名',180)+action('test','测试连接'))+'<p role="status"></p><p>测试会用当前模型发送一句固定短问答，可能产生少量费用。不会发送记忆内容，也不会保存表单。</p>':!p?group(field('首个模型（选填）','model','','也可以稍后添加',180,false)):'';
      show(p?'编辑服务商':'添加服务商',`<form autocomplete="off">${group(base)}${probe}${p?.uses.length?'<p>保存更改会影响以下记忆体：</p>'+usage():''}${warning()}<button class="pv-save">保存服务商</button></form>`+(p&&!p.uses.length&&!p.protectedCount?group(action('delete','删除服务商','pv-remove')):''));
      if(official&&p)root.querySelector('[name=id]').readOnly=true;
      candidates(models.map(m=>m.name));
    }
    function candidates(names){
      const box=root.querySelector('[data-models]');if(!box)return;
      box.innerHTML=names.length?`<label>选择模型<select><option value="">请选择</option>${names.map(n=>`<option value="${esc(n)}">${esc(n)}</option>`).join('')}</select></label>`:'';
      if(names.length){
        const select=box.querySelector('select'),model=root.querySelector('[name=model]');
        if(names.includes(model.value))select.value=model.value;
        select.onchange=()=>{if(select.value){model.value=select.value;status('')}};
      }
    }
    function editModel(index){
      const m=p.models[index];mode='model';
      show(m?'编辑模型':'添加模型',`<form data-index="${index}">${group(field('模型名称','model',m?.name||'','上游的完整模型名',180))}<p>服务商：${esc(p.name)}</p><button class="pv-save">保存模型</button></form>`+(m&&m.name!==p.model&&!p.uses.some(u=>u.modelId===m.id)&&!p.protectedCount?group(action('remove','删除模型','pv-remove')):''));
    }
    function fields(){
      const values=Object.fromEntries(new FormData(root.querySelector('form')));
      return {...values,name:values.provider,id:values.id??p?.id??port.uid(),models,clearKey:!!values.clearKey};
    }
    async function run(op,input){
      const probe=op==='models'||op==='test';
      if(!probe&&p?.uses.length&&op==='set'&&!confirm(`修改将影响 ${p.uses.map(u=>u.label).join('、')} 的摘要生成设置。确认保存？`))return;
      lock(true);status(probe?'正在连接上游…':'正在保存…');
      try{
        const result=await flow.run(op,p,input);
        if(!root.isConnected)return;
        if(op==='models'){candidates([...new Set([...result,...models.map(m=>m.name)])]);status(`读取到 ${result.length} 个模型，请选择要使用的模型。`);return}
        if(op==='test'){status(`连接成功 · ${result} 已返回有效回答。`);return}
        if(result.reload)return reload(result.message);
        list=result.rows;const saved=list.find(x=>x.id===result.id);
        draw(saved?'detail':'list',saved);toast(op==='delete'?'已删除':flow.credentials?'资料已保存，分配关系不变':'已在本机保存');
      }catch(e){status(e.message)}finally{lock(false)}
    }
    root.oninput=e=>{
      if(mode!=='provider')return;
      status('');
      if(['id','baseUrl','key','clearKey'].includes(e.target.name))candidates([]);
      const select=root.querySelector('[data-models] select');
      if(select&&e.target.name==='model')select.value=e.target.value;
      if(e.target.name==='id')root.querySelector('[name=key]').value='';
    };
    root.onsubmit=e=>{
      e.preventDefault();e.stopPropagation();if(pending)return;
      if(mode==='provider')return run('set',fields());
      if(mode==='model')changeModel(false);
    };
    function changeModel(remove){
      const form=root.querySelector('form'),index=Number(form.dataset.index),m=p.models[index];
      const next=p.models.slice(),name=form.elements.model.value.trim();
      if(remove)next.splice(index,1);else next[index]={id:m?.id||port.uid(),name};
      run('set',{id:p.id,name:p.name,baseUrl:p.baseUrl,models:next,model:m&&m.name===p.model?name:p.model});
    }
    root.onclick=e=>{
      const button=e.target.closest('[data-pv]');if(!button||pending)return;e.stopPropagation();
      const [op,i]=button.dataset.pv.split(':');
      if(op==='back')return mode==='list'||mode==='reload'?back():mode==='detail'||!p?draw():draw('detail',p);
      if(op==='refresh')return load();
      if(op==='open')return draw('detail',list[i]);
      if(op==='new'||op==='edit')return draw('provider',op==='new'?null:p);
      if(op==='add'||op==='model')return editModel(op==='add'?p.models.length:Number(i));
      if(op==='models'||op==='test')return run(op,fields());
      if(op==='remove'&&confirm('确认删除此模型？'))changeModel(true);
      if(op==='delete'&&confirm(`删除服务商「${p.name}」及其所有模型？`))run('delete');
    };
    load();
  };
  // 由组合入口提供模型字段。正式挖掘选择独立提交，不进入本机偏好表单。
  window.ProviderFields=source.credentials?{
    render:key=>key==='minerModel'?'<div data-miner-picker></div>':'<p class="shell-note">此任务尚不支持单独分配正式模型。</p>',
    mount(host,m,remember,restore,open){
      const flow=createProviderWorkflow(providerPort(),m.id);
      let pending=false;
      async function load(previous){
        host.textContent='正在读取摘要生成设置…';
        try{
          const profiles=await flow.list();if(!host.isConnected)return;
          const current=profiles.find(x=>x.uses.some(u=>u.memoryId===m.id));
          const options=profiles.filter(x=>x.hasKey&&x.model&&x.baseUrl);
          const selected=previous?options.find(x=>x.id===previous.id&&x.revision===previous.revision):current;
          host.innerHTML=`<label class="pref-field"><span>执行模型</span><select><option value="">本地 Subagent</option>${options.map((x,i)=>`<option value="${i}">${esc(x.name+' · '+x.model)}</option>`).join('')}</select></label>
            <p class="shell-note" role="status"></p><button type="button" class="pref-field" data-manage>管理 API 配置 ›</button><button type="button" class="pref-save" data-apply>应用到当前记忆体</button>`;
          const select=host.querySelector('select'),notice=host.querySelector('[role=status]');
          const choice=()=>select.value===''?null:options[Number(select.value)];
          const invalid=previous?.id&&!selected;
          if(selected&&options.includes(selected))select.value=String(options.indexOf(selected));
          else if(invalid||current&&!options.includes(current)&&!previous)select.selectedIndex=-1;
          notice.textContent=invalid?'原选择已变化，请重新选择。':current?`当前：${current.name} · ${current.model}${current.hasKey?'':'（缺少密钥）'}`:'当前：本地 Subagent';
          host.querySelector('[data-manage]').onclick=()=>{remember(choice()?{id:choice().id,revision:choice().revision}:{id:null});open()};
          host.querySelector('[data-apply]').onclick=async()=>{
            if(pending||select.selectedIndex<0){notice.textContent='请先选择执行模型。';return}
            const target=choice();pending=true;
            for(const control of host.querySelectorAll('select,button'))control.disabled=true;
            try{
              const result=await flow.run('assign',target);
              if(!host.isConnected)return;
              if(result.reload){retry(result.message);return}
              const active=result.rows.find(x=>x.uses.some(u=>u.memoryId===m.id));
              if((active?.id??null)!==(target?.id??null)){retry('分配结果未核对，请刷新。');return}
              await load();const line=host.querySelector('[role=status]');if(line)line.textContent=`已应用到「${m.label}」 · ${target?.model||'本地 Subagent'}`;
            }catch(error){notice.textContent='分配失败，服务商资料保留。'+error.message}
            finally{pending=false;for(const control of host.querySelectorAll('select,button'))control.disabled=false}
          };
        }catch{retry('无法读取摘要生成设置。')}
      }
      function retry(text){host.innerHTML=`<p class="shell-note">${esc(text)}</p><button type="button" class="pref-field">刷新配置</button>`;host.querySelector('button').onclick=()=>load()}
      load(restore);
    }
  }:null;
})();
