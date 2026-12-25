// 按条选择，不以时间边界推算中间消息。旧版范围只展示，不自动迁移。
async function openRetainView(e,save){
  const picker=MemoryExperienceService.picker(memory,e);
  if(summarySession.remote)return window.SummaryRetain.openFormal(e,{memory,session:summarySession,dates:[...new Set([...data.conversations.map(day=>day.date),e.date])].sort(),conversationLabel,save,signal:routeSignal});
  const d=summaryDialog('原文锚点','预览选择'),controller=new AbortController();
  const $=s=>d.querySelector(s),submit=$('[data-save]'),error=$('[role=alert]');
  d.addEventListener('close',()=>controller.abort(),{once:true});
  const panel=$('section');panel.className='ex191-picker';
  panel.innerHTML=`<p class="ex191-meta">${esc(e.date)} · 只保留实际勾选的消息，不自动补齐间隔。</p>
    <div class="ex191-tools">${e.retainAnchor?'<button data-remove>解除原文锚点</button>':''}<span></span></div>
    <div class="ex191-messages">正在读取当天对话…</div><div class="ex191-pages"><button data-prev>上一页</button><span></span><button data-next>下一页</button></div>`;
  const list=$('.ex191-messages'),tools=$('.ex191-tools'),pages=$('.ex191-pages');
  const ids=[String(e.id)];let pageIndex=0,preview=false,rows=[];
  const size=20;
  submit.disabled=true;pages.hidden=true;
  if(e.retainAnchor){
    if(!e.retainRefs?.length){
      const range=e.retainRange;
      $('.ex191-meta').textContent+=` 旧锚点：${range?`${range.startUtc} 至 ${range.endUtc}（不含）`:'无精确引用'}。重新确认会替换旧范围。`;
    }
    $('[data-remove]').onclick=()=>{
      if(confirm(`解除 ${e.date} ${e.time||''} 的原文锚点？事件锚点和原文不变。`))save({ids,action:'retain',on:false},d);
    };
  }
  function count(){
    const n=picker.present().length;submit.disabled=!n;
    tools.querySelector('span').textContent=`已选 ${n} 条`;
  }
  function paint(){
    const source=preview?picker.present():rows;
    const total=Math.ceil(source.length/size);
    pages.hidden=total<2;$('.ex191-pages span').textContent=`${pageIndex+1} / ${total}`;
    $('[data-prev]').disabled=!pageIndex;$('[data-next]').disabled=pageIndex+1>=total;
    list.innerHTML=source.slice(pageIndex*size,(pageIndex+1)*size).map(({row,ref})=>`<label>${preview?'':`<input type="checkbox" data-index="${ref.index}" ${picker.has(ref.index)?'checked':''}>`}<span><small>第 ${ref.index+1} 条 · ${esc(row.time)} · ${esc(conversationLabel(row))}</small>${esc(row.text)}</span></label>`).join('')||'当天没有对话。';
    list.scrollTop=0;count();
  }
  $('[data-prev]').onclick=()=>{pageIndex--;paint();};$('[data-next]').onclick=()=>{pageIndex++;paint();};
  list.onchange=ev=>{picker.toggle(Number(ev.target.dataset.index),ev.target.checked);count();};
  submit.onclick=async()=>{
    if(!preview){
      preview=true;pageIndex=0;submit.textContent='确认保存';
      const back=document.createElement('button');back.textContent='修改选择';tools.prepend(back);
      back.onclick=()=>{preview=false;pageIndex=0;back.remove();submit.textContent='预览选择';paint();};
      paint();return;
    }
    submit.disabled=true;panel.inert=true;
    try{
      const refs=await picker.verify(controller.signal);
      if(d.open)save({ids,action:'retain',on:true,refs},d);
    }catch{error.textContent='无法核对原文，请关闭后重新选择。';}
    finally{panel.inert=false;}
  };
  if(!data.conversations.some(day=>day.date===e.date)){list.textContent='当天没有对话。';return;}
  try{rows=await picker.load(controller.signal);if(d.open)paint();}
  catch{list.textContent='无法核对当天原文。请检查连接和旧引用，关闭后重试。';}
}
