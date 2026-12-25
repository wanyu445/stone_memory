// 端口只读档案和任务；被受理不代表已生成，任何不确定状态都只重新查询。
function createDreamWorkflow({memoryId,port,schedule=setTimeout,cancel=clearTimeout}) {
  if(!memoryId||!port)throw Error('织梦不可用');
  let state={phase:'loading',rows:[],day:''},timer,listener,checking=false;
  const active=['accepted','queued','running'];
  function publish(next){
    state={...state,...next};
    state.canStart=['idle','completed','failed','rejected'].includes(state.phase);
    cancel(timer);
    if(listener&&active.includes(state.phase))timer=schedule(query,600);
    listener?.(state);
    return state;
  }
  function query(){
    if(checking)return state;
    checking=true;
    let rows=state.rows,task;
    try{
      rows=port.archive(memoryId);
      task=port.latest(memoryId);
      if(task?.phase==='completed'){
        // 终态出现于两次读之间时，再核对一次归属日。
        if(!rows.some(r=>r.id===task.id&&r.date===task.day))rows=port.archive(memoryId);
        if(!rows.some(r=>r.id===task.id&&r.date===task.day))throw Error('档案未同步');
      }
    }catch{
      checking=false;
      const known=task?.phase==='completed'||['refreshFailed','completed'].includes(state.phase);
      return publish({rows,phase:known?'refreshFailed':state.day?'unknown':'readFailed',day:task?.day||state.day});
    }
    checking=false;
    if(!task&&['unknown','refreshFailed',...active].includes(state.phase))return publish({rows,phase:'unknown'});
    return publish({rows,phase:task?.phase||'idle',day:task?.day||''});
  }
  function start(day){
    if(checking||!state.canStart||!/^\d{4}-\d\d-\d\d$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)return state;
    checking=true;
    let receipt;
    try{receipt=port.submit(memoryId,day)}catch{receipt={phase:'unknown',day}}
    checking=false;
    return publish({phase:receipt.phase,day:receipt.day});
  }
  return {
    subscribe(fn){listener=fn;query();return ()=>{if(listener===fn){listener=null;cancel(timer)}}},
    query,start,
    automatic:()=>port.automatic(memoryId),setAutomatic:value=>port.setAutomatic(memoryId,value),
    preferences:()=>port.preferences(memoryId),savePreferences:(version,value)=>port.savePreferences(memoryId,version,value)
  };
}
if(typeof module!=='undefined')module.exports=createDreamWorkflow;
