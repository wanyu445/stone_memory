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
