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
