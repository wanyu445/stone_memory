// 模拟与正式数据共用这一组意图；摘要操作只用局部反馈，不重绘整页。
let summarySession;
function refreshSummaryRows(){
  data.events=summarySession.rows();
  data.anchors=data.events.filter(e=>e.kind==='summaries'&&(e.eventAnchor||e.retainAnchor));
  if(data.counts)data.counts.anchors=data.anchors.length;
  digestIndex.delete(data);
}
function summaryFlags(e){return window.SummaryCard.flags(e)}
function summaryView(total,shown,nav,option){
  const entries=shown.map(e=>window.SummaryCard.card(e,{remote:summarySession.remote,trace:row=>trace(row.date,row.time)})).join('');
  return `<section class="st-list ex-list"><div class="ex-title"><button type="button" data-back>‹ 记忆</button><h2>${labels[category]}</h2><span data-record-total>${total==null?'':total+' 则'}</span></div>
    <p class="sm-hint">${summarySession.readOnly?esc(summarySession.error||'当前只读，摘要与锚点写入未接入。'):summarySession.remote?'改文或改重要度后保留人工稿。隐藏不删除锚点，已设锚点不代表已注入。':'快照模拟 · 仅保存在此浏览器。隐藏不删除锚点，已设锚点不代表已注入。'}</p>
    <div class="ex-controls"><input id="st-search" type="search" aria-label="搜索经历" placeholder="搜索经历或核心词" value="${esc(query)}"><select data-filter="score" aria-label="重要度">${option('','重要度',filters.score)}${[5,4,3,2,1].map(n=>option(String(n),'重要度 '+n,filters.score)).join('')}</select></div>
    <div class="ex-controls"><input aria-label="日期" type="date" data-filter="date" value="${esc(filters.date)}"><select data-filter="state" aria-label="筛选状态">${[['','全部状态'],['hidden','已隐藏'],['event','事件锚点'],['retain','原文锚点']].map(([v,l])=>option(v,l,filters.state)).join('')}</select><button type="button" data-sort>${filters.order==='asc'?'最早':'最新'}</button><button type="button" data-clear-ex>清空</button></div>
    <div data-record-results><div class="ex-status">${nav}</div><div class="st-list-items">${recordStatus()||entries||'<p class="st-empty">没有符合条件的经历</p>'}</div>${nav}</div></section>`;
}
function bindSummaryView(el,go){
  const session=summarySession,signal=routeSignal;
  const findRow=id=>(recordPage?.rows??data.events).find(e=>e.kind==='summaries'&&String(e.id)===String(id));
  function rowMatches(row){
    if(category==='anchors')return !!(row.eventAnchor||row.retainAnchor);
    const state=filters.state;
    if(state==='event'&&!row.eventAnchor)return false;
    if(state==='retain'&&!row.retainAnchor)return false;
    if(state&&!['event','retain'].includes(state)&&row.summaryMode!==state)return false;
    if(filters.score&&String(row.importance)!==String(filters.score))return false;
    if(filters.date&&row.date!==filters.date)return false;
    const needle=query.trim().toLowerCase();
    return !needle||[row.text,row.coarseSummary,...(row.coreTerms||[])].join(' ').toLowerCase().includes(needle);
  }
  function removeFromView(row){
    const item=[...el.querySelectorAll('.st-list-item[data-ex-id]')].find(n=>n.dataset.exId===String(row.id));if(item)item.remove();
    if(recordPage?.rows){
      const index=recordPage.rows.indexOf(row);if(index>=0)recordPage.rows.splice(index,1);
      recordPage.total=Math.max(0,recordPage.total-1);
      const total=el.parentElement?.querySelector('[data-record-total]')||el.querySelector('[data-record-total]');if(total)total.textContent=recordPage.total+' 则';
    }else{
      const total=el.querySelector('[data-record-total]');if(total)total.textContent=experienceRows().length+' 则';
    }
  }
  window.SummaryCard.bind(el,{
    session,signal,findRow,rowMatches,removeFromView,
    isActive:()=>session===summarySession,
    openRetain:(row,save)=>openRetainView(row,save),
    onCalendar:result=>{if(result.calendar){data.anchorCounts=result.calendar.anchorCounts;if(data.counts)data.counts.anchors=result.calendar.anchorCounts?.total||0}},
    onMutated:()=>{journal?.clearCache?.();recordFlow?.clearCache?.()},
    onSnapshotRefresh:()=>refreshSummaryRows(),
    onChange:(t,ev)=>{
      if(t.matches('.ex-pages input')){go(+t.value);return true}
      if(t.dataset.filter){filters[t.dataset.filter]=t.value;page=1;render();return true}
      return false;
    },
    onClick:(b,ev)=>{
      if(b.dataset.step){go(page+Number(b.dataset.step));return true}
      if(b.hasAttribute('data-sort')){filters.order=filters.order==='asc'?'desc':'asc';page=1;render();return true}
      if(b.hasAttribute('data-clear-ex')){query='';resetFilters();render();return true}
      return false;
    },
    onKeydown:ev=>{if(ev.key==='Enter'&&ev.target.matches('.ex-pages input'))go(+ev.target.value)}
  });
}
function summaryFailure(message){window.SummaryCard.failure(message,routeSignal)}
function summaryDialog(title,action){return window.SummaryCard.dialog(title,action,routeSignal)}
// @include strata/retain-view.js
