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
