// 经历、锚点和特征共用一份当前页；不把分页结果拼回日常或快照底稿。
function createRecordPageWorkflow(memory,readPage,notify){
  let active, key, state;
  const cache=new Map(),CACHE_TTL=30000;
  function clearCache(){cache.clear()}
  function dispose(){
    active?.abort();
    active=key=state=undefined;
  }
  function load(intent){
    const {category,page,search='',facet,score,date,order,state:filter}=intent;
    const params={kind:category==='features'?'features':'summaries',page,search:search.trim()};
    if(params.kind==='features'){
      if(facet)params.facet=facet;
    }else{
      if(category==='anchors')params.anchorsOnly=true;
      if(score)params.score=score;
      if(filter)params.state=filter;
      if(date)params.date=date;
      params.order=order||'desc';
    }
    const next=JSON.stringify(params);
    if(next===key)return state;
    const hit=cache.get(next);
    if(hit&&Date.now()-hit.at<CACHE_TTL){
      active?.abort();active=undefined;key=next;
      state={...hit.state,rows:hit.state.rows.slice()};return state;
    }
    dispose();key=next;
    active=new AbortController();
    state={phase:'loading',rows:[]};
    request(params,active.signal,next);
    return state;
  }
  async function request(params,signal,cacheKey){
    try{
      // 即使端口同步拒绝，也应先返回加载中状态。
      await Promise.resolve();
      if(signal.aborted)return;
      const result=await readPage(memory,params,{signal});
      if(signal.aborted)return;
      const {page,pageSize,total,totalPages,rows}=result;
      if(![page,pageSize,total,totalPages].every(Number.isSafeInteger)||page<1||pageSize<1||total<0||totalPages<0||page>Math.max(1,totalPages)||!Array.isArray(rows)||rows.length>pageSize)throw Error();
      state={phase:'ready',page,total,totalPages,rows};
      const finalKey=JSON.stringify({...params,page});
      key=finalKey;
      cache.set(finalKey,{state:{...state,rows:rows.slice()},at:Date.now()});
      if(cache.size>40)cache.delete(cache.keys().next().value);
    }catch{
      if(signal.aborted)return;
      state={phase:'error',rows:[]};
    }
    notify(state);
  }
  return {load,dispose,clearCache,params:()=>key&&JSON.parse(key)};
}
