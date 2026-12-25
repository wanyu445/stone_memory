// 摘要卡片与经历审阅共用的纯展示与交互组件。只通过注入的会话、信号和回调工作。
window.SummaryCard=(()=>{
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const hasOwn=(value,key)=>Object.prototype.hasOwnProperty.call(value||{},key);
 function flags(e){
   const hidden=e.summaryMode==='hidden';
   return `${esc(e.date)} ${esc(e.time)}${hidden?'<span class="summary-flag"> · 已隐藏</span>':''}${e.manualProtected?'<span class="summary-flag"> · 人工稿</span>':''}`;
 }
 function card(e,{remote=false,trace=null}={}){
   const id=String(e.id),hidden=e.summaryMode==='hidden';
   return `<div class="st-list-item" data-ex-id="${esc(id)}"><article class="st-card sm-reading sm-sheet ex-row">
     <header><span data-row-flags>${flags(e)}</span><span class="sm-rank">重要度 ${esc(e.importance??'—')}</span><button type="button" data-edit>编辑摘要</button></header>
     <div class="sm-body" data-summary-text>${esc(e.text)}</div>
     ${e.coarseSummary?`<details><summary>旧版精简文本</summary><div class="sm-body">${esc(e.coarseSummary)}</div></details>`:''}
     <div class="ex-quick"><label><input type="checkbox" data-quick="retain" ${e.retainAnchor?'checked':''}>常驻原文</label><button type="button" data-see-retain ${remote&&e.retainAnchor?'':'hidden'}>查看原文</button><label><input type="checkbox" data-quick="event" ${e.eventAnchor?'checked':''}>常驻经历</label><label><input type="checkbox" data-quick="hidden" ${hidden?'checked':''}>隐藏经历</label><span data-row-pending role="status"></span>${typeof trace==='function'?trace(e):trace||''}</div>
     </article></div>`;
 }
 function failure(message,signal){
   const d=document.createElement('dialog');d.className='ex191 ex-save-fail';d.setAttribute('aria-label','保存失败');
   d.innerHTML=`<header><strong>保存失败</strong></header><section><p>${esc(message||'请求未成功。')}</p><p class="ex191-meta">请检查网络连接、登录状态，或摘要是否已在其他窗口被修改。确认后再重新操作。</p></section><footer><button type="button" data-ok>知道了</button></footer>`;
   const close=()=>d.close();d.querySelector('[data-ok]').onclick=close;
   signal?.addEventListener('abort',close,{once:true});
   d.addEventListener('close',()=>{signal?.removeEventListener('abort',close);d.remove();},{once:true});
   document.body.append(d);d.showModal();
 }
 function dialog(title,action,signal){
   const d=document.createElement('dialog');d.className='ex191';d.setAttribute('aria-label',title);
   d.innerHTML=`<header><button data-cancel>取消</button><strong>${title}</strong><button data-save>${action}</button></header><section class="ex191-edit"></section><p class="ex191-error" role="alert"></p>`;
   d.querySelector('[data-cancel]').onclick=()=>d.close();
   const close=()=>d.close();signal?.addEventListener('abort',close,{once:true});
   d.addEventListener('close',()=>{signal?.removeEventListener('abort',close);d.remove();});
   document.body.append(d);d.showModal();return d;
 }
 function bind(el,options){
   const session=options.session,signal=options.signal;
   if(!session||!signal)throw Error('摘要组件缺少会话或取消信号');
   const findRow=options.findRow,rowMatches=options.rowMatches||(()=>true),removeFromView=options.removeFromView||(()=>{});
   const isActive=options.isActive||(()=>el.isConnected&&!signal.aborted);
   const defer=options.defer||((fn,ms)=>{const handle=setTimeout(fn,ms);return ()=>clearTimeout(handle)});
   const pendingIds=new Set(),quickStates=new Map();
   const FLUSH_MS=800;
   let flushTimer=null;
   const previousState=row=>Object.fromEntries(['text','importance','manualProtected','summaryMode','eventAnchor','retainAnchor','retainIds','retainRange'].map(k=>[k,row[k]]));
   const snapshotRow=row=>({...row,retainIds:Array.isArray(row.retainIds)?[...row.retainIds]:row.retainIds});
   const activeUI=()=>isActive()&&el.isConnected&&!signal.aborted;
   const readOnly=()=>!!session.readOnly||!el.isConnected||signal.aborted;
   const rowEl=id=>[...el.querySelectorAll('.st-list-item[data-ex-id]')].find(n=>n.dataset.exId===String(id));
   function quickFor(row){
     const id=String(row.id);let state=quickStates.get(id);
     if(!state){state={row,base:snapshotRow(row),desired:{}};quickStates.set(id,state)}
     return state;
   }
   function nextDiff(state){
     const d=state.desired,b=state.base;
     if(d.hidden!==undefined&&((b.summaryMode==='hidden')!==d.hidden))return {action:d.hidden?'hide':'restore'};
     if(d.eventAnchor!==undefined&&!!b.eventAnchor!==d.eventAnchor)return {action:'event',on:d.eventAnchor};
     if(d.retainAnchor!==undefined&&!!b.retainAnchor!==d.retainAnchor)return {action:'retain',on:d.retainAnchor};
     return null;
   }
   function applyDesired(state){
     const row=state.row,d=state.desired,b=state.base;
     if(d.hidden!==undefined)row.summaryMode=d.hidden?'hidden':(b.summaryMode==='hidden'?'daily':b.summaryMode);
     if(d.eventAnchor!==undefined)row.eventAnchor=d.eventAnchor;
     if(d.retainAnchor!==undefined){row.retainAnchor=d.retainAnchor;if(!d.retainAnchor){row.retainIds=[];row.retainRange=null}}
   }
   function scheduleFlush(){
     if(flushTimer)return;
     flushTimer=defer(()=>{flushTimer=null;for(const id of [...quickStates.keys()])runRow(id)},FLUSH_MS);
   }
   async function runRow(id,immediate=false){
     const state=quickStates.get(id);if(!state)return;
     if(state.inflight)return state.inflight;
     const startVersion=state.version||0;
     const task=(async()=>{
       while(quickStates.get(id)===state){
         const diff=nextDiff(state);
         if(!diff){
           quickStates.delete(id);
           if(activeUI()){const current=findRow(id)||state.row;paintRow(current);if(!rowMatches(current))removeFromView(current)}
           break;
         }
         const row=state.row,intent={ids:[id],action:diff.action,...(diff.on!==undefined?{on:diff.on}:{})};
         let result;
         try{
           const request=session.submit({...intent,row,confirmed:true});
           result=session.remote?await request:request;
         }catch{
           quickStates.delete(id);
           if(activeUI()){if(session.remote)Object.assign(row,state.base);paintRow(row)}
           failure('保存结果未核实，已恢复为原来的状态。请检查网络连接、登录状态，或摘要是否已在其他窗口被修改。',signal);
           break;
         }
         if(result.calendar)options.onCalendar?.(result);
         if(result.row)Object.assign(state.row,result.row);
         if(result.saved?.includes(id)){
           if(session.remote&&!result.row){
             state.row._needsReload=true;quickStates.delete(id);
             if(activeUI())paintRow(state.row);
             failure(result.message||'已保存，但刷新失败，请重新加载核对。',signal);
             break;
           }
           state.base=snapshotRow(state.row);applyDesired(state);options.onMutated?.();
           if(activeUI()){
             const current=findRow(id)||state.row;
             if(current!==state.row){Object.assign(current,state.row);state.row=current}
             paintRow(state.row,'',true);
           }
           if(!immediate&&(state.version||0)!==startVersion){scheduleFlush();break}
           continue;
         }
         quickStates.delete(id);
         if(!result.row&&session.remote)Object.assign(state.row,state.base);
         if(activeUI()){
           const current=findRow(id)||state.row;
           if(current!==state.row)Object.assign(current,state.row);
           paintRow(current);
           if(result.row&&!rowMatches(current))removeFromView(current);
         }
         failure(result.message||'保存失败，请检查后重试。',signal);
         break;
       }
     })().finally(()=>{if(state.inflight===task)delete state.inflight});
     state.inflight=task;return task;
   }
   async function flushRowNow(id){
     while(quickStates.has(id)){
       const state=quickStates.get(id);
       await runRow(id,true);
       if(quickStates.get(id)===state&&!state.inflight&&!nextDiff(state)){quickStates.delete(id);break}
     }
   }
   function paintRow(row,status='',busy=false){
     const item=rowEl(row.id);if(!item)return;
     const card=item.querySelector('.ex-row');if(!card)return;
     const flags=card.querySelector('[data-row-flags]');if(flags)flags.innerHTML=flagsFor(row);
     const rank=card.querySelector('.sm-rank');if(rank)rank.textContent=`重要度 ${row.importance??'—'}`;
     const body=card.querySelector('[data-summary-text]');if(body)body.textContent=row.text??'';
     for(const box of card.querySelectorAll('[data-quick]'))box.checked=box.dataset.quick==='retain'?!!row.retainAnchor:box.dataset.quick==='event'?!!row.eventAnchor:row.summaryMode==='hidden';
     const see=card.querySelector('[data-see-retain]');if(see)see.hidden=!(session.remote&&row.retainAnchor);
     const pending=card.querySelector('[data-row-pending]');if(pending)pending.textContent=status;
     card.classList.toggle('is-pending',busy);card.setAttribute('aria-busy',String(busy));
     for(const node of card.querySelectorAll('[data-quick],[data-edit],[data-see-retain]'))node.disabled=!!row._needsReload;
   }
   const flagsFor=flags;
   if(readOnly()){
     el.querySelectorAll('[data-edit]').forEach(n=>n.remove());
     el.querySelectorAll('.ex-quick label').forEach(label=>{
       const box=label.querySelector('[data-quick]');
       if(box.checked&&box.dataset.quick!=='hidden'){const span=document.createElement('span');span.textContent=label.textContent;label.replaceWith(span)}
       else label.remove();
     });
   }
   function applyOptimistic(row,intent){
     if(intent.action==='edit'){
       row.text=intent.text;if(intent.importance!==undefined)row.importance=intent.importance;
       row.manualProtected=true;if(session.remote&&row.summaryMode!=='hidden')row.summaryMode='daily';
     }else if(intent.action==='importance'){row.importance=intent.importance;row.manualProtected=true}
     else if(intent.action==='event')row.eventAnchor=intent.on;
     else if(intent.action==='hide')row.summaryMode='hidden';
     else if(intent.action==='restore')row.summaryMode='daily';
     else if(intent.action==='retain'){row.retainAnchor=intent.on;if(intent.on)row.retainRange=null;else{row.retainIds=[];row.retainRange=null}}
   }
   async function save(intent,dialogEl,{quick=false,previous=null,row=null}={}){
     if(readOnly())return;
     const id=String(intent.ids[0]),target=row||findRow(id);if(!target)return;
     const rollback=previous||previousState(target);
     if(dialogEl){applyOptimistic(target,intent);dialogEl.close()}
     pendingIds.add(id);paintRow(target,'',true);
     let result;
     try{
       const request=session.submit({...intent,row:target,confirmed:true});
       result=session.remote?await request:request;
       if(result.calendar)options.onCalendar?.(result);
       if(!session.remote)options.onSnapshotRefresh?.();
       const current=findRow(id)||target;
       if(result.row)Object.assign(current,result.row);
       const saved=result.saved?.includes(id);
       if(saved){
         options.onMutated?.();
         if(session.remote&&!result.row)current._needsReload=true;
         paintRow(current);if(!rowMatches(current))removeFromView(current);
         if(session.remote&&!result.row)failure(result.message||'已保存，但刷新失败，请重新加载核对。',signal);
       }else{
         if(!result.row&&session.remote)Object.assign(current,rollback);
         if((result.unknown||result.locked)&&!result.row)current._needsReload=true;
         paintRow(current);if(result.row&&!rowMatches(current))removeFromView(current);
         failure(result.message||'保存失败，请检查后重试。',signal);
       }
     }catch{
       const current=findRow(id)||target;
       if(!session.remote)options.onSnapshotRefresh?.();
       else if(!result?.row)Object.assign(current,rollback);
       paintRow(current);failure('保存结果未核实，已恢复为原来的状态。请检查网络连接、登录状态，或摘要是否已在其他窗口被修改。',signal);
     }finally{pendingIds.delete(id)}
   }
   if(options.onKeydown)el.onkeydown=options.onKeydown;
   signal.addEventListener('abort',()=>{if(flushTimer){flushTimer();flushTimer=null}for(const id of [...quickStates.keys()])runRow(id,true)},{once:true});
   el.onchange=async ev=>{
     const t=ev.target;
     if(options.onChange?.(t,ev))return;
     if(!t.matches('[data-quick]')||readOnly())return;
     const id=String(t.closest('[data-ex-id]')?.dataset.exId),e=findRow(id),op=t.dataset.quick;
     if(!e)return;
     if(pendingIds.has(id)){paintRow(e,'',true);return}
     if(op==='retain'){
       if(t.checked){
         t.checked=false;
         if(quickStates.has(id)){await flushRowNow(id);if(readOnly())return}
         const open=options.openRetain;if(!open){t.checked=false;return}
         return open(findRow(id)||e,save);
       }
       if(!session.remote){const previous=previousState(e),intent={ids:[id],action:'retain',on:false};applyOptimistic(e,intent);return save(intent,null,{quick:true,previous,row:e})}
       const state=quickFor(e);state.version=(state.version||0)+1;state.desired.retainAnchor=false;applyDesired(state);paintRow(e,'',true);scheduleFlush();return;
     }
     if(!session.remote){const previous=previousState(e),intent=op==='event'?{ids:[id],action:'event',on:t.checked}:{ids:[id],action:t.checked?'hide':'restore'};applyOptimistic(e,intent);return save(intent,null,{quick:true,previous,row:e})}
     const state=quickFor(e);state.version=(state.version||0)+1;
     if(op==='event')state.desired.eventAnchor=t.checked;else state.desired.hidden=t.checked;
     applyDesired(state);paintRow(e,'',true);scheduleFlush();
   };
   el.onclick=async ev=>{
     const b=ev.target.closest('button');if(!b)return;
     if(options.onClick?.(b,ev))return;
     let e=findRow(b.closest('[data-ex-id]')?.dataset.exId);if(!e)return;
     const id=String(e.id);
     if(pendingIds.has(id))return;
     if(quickStates.has(id)&&(b.hasAttribute('data-see-retain')||b.hasAttribute('data-edit'))){
       await flushRowNow(id);if(readOnly())return;e=findRow(id)||e;
     }
     if(b.hasAttribute('data-see-retain')){
       const open=options.openRetain;if(open)return open(e,save);return;
     }
     if(b.hasAttribute('data-edit')){
       if(readOnly())return;
       const d=dialog('编辑摘要',session.remote?'保存':'保存到模拟库',signal),panel=d.querySelector('section');
       const originalImportance=Number.isInteger(Number(e.importance))?Number(e.importance):null;
       panel.innerHTML=`<label>正文<textarea data-edit-text rows="9" aria-label="经历正文"></textarea></label>
         <label class="ex191-line"><span>重要度</span><select data-edit-importance aria-label="重要度">${originalImportance===null?'<option value="">未设置</option>':''}${[1,2,3,4,5].map(n=>`<option value="${n}" ${n===originalImportance?'selected':''}>${n}</option>`).join('')}</select></label>
         <p class="ex191-meta">1 最低 · 5 最高。改正文或重要度都会作为人工稿保留。</p>`;
       const text=panel.querySelector('[data-edit-text]'),importance=panel.querySelector('[data-edit-importance]');
       text.value=e.text;text.focus();
       d.querySelector('[data-save]').onclick=()=>{
         const nextText=text.value.trim(),raw=importance.value,nextImportance=raw===''?undefined:Number(raw);
         if(!nextText){d.querySelector('[role=alert]').textContent='正文不能为空';return}
         const textChanged=nextText!==String(e.text).trim(),importanceChanged=nextImportance!==undefined&&nextImportance!==originalImportance;
         if(!textChanged&&!importanceChanged){d.close();return}
         if(!textChanged)return save({ids:[id],action:'importance',importance:nextImportance},d);
         return save({ids:[id],action:'edit',text:nextText,...(nextImportance!==undefined?{importance:nextImportance}:{})},d);
       };
     }
   };
 }
 return {flags,card,failure,dialog,bind};
})();
// 正式原文选择器：只依赖注入的记忆体、会话、日期和保存回调。
window.SummaryRetain=(()=>{
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function openFormal(e,ctx){
   const {memory,session,dates=[],conversationLabel=row=>row.role==='user'?'用户':'助手',save,signal}=ctx;
   const picker=MemoryExperienceService.picker(memory,e);
   const d=SummaryCard.dialog('常驻原文','预览选择',signal),panel=d.querySelector('section');
   const $=s=>d.querySelector(s),submit=$('[data-save]'),error=$('[role=alert]');
   panel.className='ex191-picker';
   const dayDates=[...new Set([...dates,e.date])].filter(Boolean).sort();
   let mode=e.retainAnchor?'retained':'conversations',date=e.date,page=1,rows=[];
   d.addEventListener('close',picker.stop,{once:true});
   panel.innerHTML=`<p class="ex191-meta">${e.retainAnchor&&!e.retainIds?.length?'旧时间范围锚点。重新选择并确认后才会替换。':'只保留勾选的消息，切换日期不清空选择。'}</p>
     <div class="ex191-tools"><select aria-label="原文日期" data-retain-date>${dayDates.map(v=>`<option ${v===date?'selected':''}>${esc(v)}</option>`).join('')}</select><button data-change>修改选择</button><span></span></div>
     <div class="ex191-messages"></div><div class="ex191-pages"><button data-prev>上一页</button><span></span><button data-next>下一页</button></div>`;
   const list=$('.ex191-messages'),select=$('[data-retain-date]'),change=$('[data-change]');
   function count(){const n=picker.ids().length;$('.ex191-tools span').textContent=mode==='retained'?'已保存':`已选 ${n} 条`;submit.disabled=mode==='retained'||!n}
   async function paint(){
     panel.inert=true;submit.disabled=true;list.textContent='读取中…';error.textContent='';
     select.hidden=mode!=='conversations';change.hidden=!select.hidden;submit.hidden=mode==='retained';submit.textContent=mode==='preview'?'确认保存':'预览选择';
     try{
       const result=mode==='preview'?picker.preview(page):await picker.load(mode,date,page);
       if(!d.open)return;
       rows=result.rows;page=result.page;
       if(result.missing)error.textContent=`有 ${result.missing} 条原文已缺失，请核对。`;
       list.innerHTML=rows.map((row,i)=>`<label>${mode==='conversations'?`<input type="checkbox" data-index="${i}" ${picker.has(row.id)?'checked':''}>`:''}<span><small>${esc(row.date)} · ${esc(row.time)} · ${esc(conversationLabel(row))}</small>${esc(row.text)}</span></label>`).join('')||'暂无原文';
       list.scrollTop=0;$('.ex191-pages span').textContent=`${page} / ${Math.max(1,result.totalPages)}`;
       $('[data-prev]').disabled=page<=1;$('[data-next]').disabled=page>=result.totalPages;count();
     }catch{list.textContent='读取失败，请关闭后重试。'}finally{panel.inert=false}
   }
   select.onchange=()=>{date=select.value;page=1;paint()};
   $('[data-prev]').onclick=()=>{page--;paint()};$('[data-next]').onclick=()=>{page++;paint()};
   list.onchange=ev=>{picker.toggle(rows[Number(ev.target.dataset.index)],ev.target.checked);count()};
   change.onclick=async()=>{
     if(mode==='retained'){
       panel.inert=true;
       try{await picker.begin()}catch{error.textContent='无法核对旧选区，请关闭后重新读取。';return}finally{panel.inert=false}
     }
     mode='conversations';page=1;paint();
   };
   submit.onclick=()=>{
     if(mode==='preview'){panel.inert=true;return save({ids:[String(e.id)],action:'retain',on:true,refs:picker.ids()},d)}
     mode='preview';page=1;paint();
   };
   paint();
 }
 return {openFormal};
})();
