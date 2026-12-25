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
