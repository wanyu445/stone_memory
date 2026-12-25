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
