  // @include strata/summary-view.js
  const historySize=20;
  let pendingVerification=false,recordFlow,recordPage,recordOwner,recordPagePaused=false;
  function disposeRecordPage(){
    pendingVerification=false;
    if(recordFlow)recordPagePaused=true;
    recordFlow?.dispose();
    recordFlow=recordPage=recordOwner=null;
  }
  function applyRecordResult(result){
    recordPage=result;
    if(result.phase==='ready'){page=result.page;pendingVerification=false;}
    // 仅替换结果和计数，响应不能抢走搜索框焦点或中断输入法。
    const host=root.querySelector('[data-record-results]');
    if(!host)return;
    const template=document.createElement('template');
    template.innerHTML=list();
    for(const selector of ['[data-record-total]','[data-record-results]']){
      root.querySelector(selector).replaceChildren(...template.content.querySelector(selector).childNodes);
    }
    if(category!=='features')attachExperiences(root.querySelector('.ex-list'));
    else if(pendingTrail)restoreTrail(pendingTrail);
  }
  function syncRecordPage(readPage){
    if(recordOwner!==data||!['summaries','anchors','features'].includes(category))disposeRecordPage();
    recordPagePaused=false;
    if(!readPage||!['summaries','anchors','features'].includes(category))return;
    if(!recordFlow)root.addEventListener('click',retryRecordPage);
    recordOwner=data;
    recordFlow??=createRecordPageWorkflow(memory,readPage,applyRecordResult);
    recordPage=recordFlow.load({...filters,category,page,search:query,facet});
  }
  function retryRecordPage(event){
    if(recordFlow&&event.target.closest('[data-record-retry]')){recordFlow.dispose();render();}
  }
  function recordStatus(){
    if(recordPage?.phase==='loading')return '<p class="st-empty" role="status">载入中…</p>';
    if(recordPage?.phase==='error')return `<p class="st-empty" role="alert">${pendingVerification?'已保存，但刷新失败，请重新核对。':'暂时无法载入。'}<button data-record-retry>重试</button></p>`;
    return '';
  }
  let filters={};
  function resetFilters(){filters={score:'',date:'',order:'desc',state:''};page=1;}
  function restoreExperiences(){
    recentIndex=0;bookTarget=null;facet='';resetFilters();
    summarySession=MemoryExperienceService.open(memory,data.events);
    refreshSummaryRows();
  }
  function experienceRows(){
    const q=query.trim().toLowerCase();
    const state=e=>!filters.state||(filters.state==='event'?e.eventAnchor:filters.state==='retain'?e.retainAnchor:e.summaryMode===filters.state);
    return (category==='anchors'?data.anchors:data.events).filter(e=>e.kind==='summaries'&&state(e)&&(!filters.score||String(e.importance)===filters.score)&&(!filters.date||e.date===filters.date)&&(!q||[e.text,e.coarseSummary,...(e.coreTerms||[])].join(' ').toLowerCase().includes(q))).sort((a,b)=>(filters.order==='asc'?1:-1)*(a.date.localeCompare(b.date)||(a.time||'').localeCompare(b.time||'')));
  }
  function experiencePage(){
    const rows=recordPage?.rows??experienceRows();
    const total=recordPage?.totalPages??Math.max(1,Math.ceil(rows.length/historySize));
    if(!recordPage){
      page=Math.min(page,total);
    }
    const shown=recordPage?rows:rows.slice((page-1)*historySize,page*historySize);
    const option=(v,l,sel)=>`<option value="${v}" ${v===sel?'selected':''}>${l}</option>`;
    const nav=`<div class="ex-pages"><button data-step="-1" ${page<=1?'disabled':''}>上一页</button><input aria-label="跳转页码" value="${page}" type="number" min="1" max="${total}" inputmode="numeric"><span>/ ${total}</span><button data-step="1" ${page>=total?'disabled':''}>下一页</button></div>`;
    return summaryView(recordPage?recordPage.total:rows.length,shown,total>1?nav:'',option);
  }
  function getExp(el){const id=el.closest('[data-ex-id]')?.dataset.exId;return (recordPage?.rows??data.events).find(e=>e.kind==='summaries'&&String(e.id)===id);}
  function attachExperiences(el){
    const go=n=>{
      const total=recordPage?.totalPages??Math.max(1,Math.ceil(experienceRows().length/historySize));
      page=Math.max(1,Math.min(total,Math.floor(n)||1));
      if(!recordFlow)return render();
      applyRecordResult(recordFlow.load({...filters,category,page,search:query,facet}));
      window.scrollTo(0,0);
    };
    return bindSummaryView(el,go);
  }
