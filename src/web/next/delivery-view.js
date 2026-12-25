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
