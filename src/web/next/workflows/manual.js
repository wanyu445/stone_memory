// 普通批次和选段队列独立查询。任何写请求都只发送一次。
function manualTasks(id,port,signal,render,notice,clock){
  let writing=false,serial=0,timer,days=[],timestamps=new Set(),targetDate='',locked=false;
  const running=s=>['queued','running','cancelling','pending'].includes(s);
  const read=(op,input={})=>port(id,op,input,signal);
  const pause=()=>{clock.cancel(timer);serial++};
  signal.addEventListener('abort',pause,{once:true});
  async function refresh(date=targetDate){
    pause();const version=serial;targetDate=date;
    try{
      const {job,dates}=await read('status');
      if(version!==serial||signal.aborted)return;
      if(!Array.isArray(dates)||!dates.every(d=>/^\d{4}-\d\d-\d\d$/.test(d.date))||job?.threadId&&job.threadId!==id)throw Error();
      const jobs=date?(await read('targeted-jobs',{date})).jobs:[];
      if(version!==serial||signal.aborted)return;
      if(!Array.isArray(jobs))throw Error();
      days=dates;locked=false;render({job,dates,jobs});
      if(running(job?.status)||jobs.some(j=>running(j.status)))timer=clock.later(()=>refresh(),2400);
    }catch{if(!signal.aborted&&version===serial)notice('未能核实进度，请刷新任务。')}
  }
  async function load(date){
    timestamps.clear();targetDate=date;
    if(!days.some(d=>d.date===date))throw Error();
    const result=await read('targeted-messages',{date});
    if(result.date!==date||targetDate!==date||!Array.isArray(result.rows)||signal.aborted)throw Error();
    timestamps=new Set(result.rows.map(r=>r.timestamp));await refresh(date);return result.rows;
  }
  async function submit(op,{dates=[],mode,overwrite=false,anchors=false,selected=[],instruction=''}){
    if(writing||locked||signal.aborted)return '请先刷新任务';
    if(!['start','flash-check','stop','targeted'].includes(op))return '未知操作';
    const date=dates[0];let input={};
    if(op!=='stop'&&(!date||dates.some(d=>!days.some(r=>r.date===d))))return '请选择有对话的日期';
    if(op==='flash-check')input={date};
    if(op==='start')input={dates,mode,forceDates:overwrite?dates:[],overwriteProtected:overwrite,removeAnchors:overwrite&&anchors};
    if(op==='targeted'){
      if(date!==targetDate||!selected.length||selected.some(t=>!timestamps.has(t)))return '请重新选择片段';
      input={date,mode,timestamps:[...new Set(selected)],instruction};
    }
    writing=true;pause();let message;
    try{
      const result=await port(id,op,input);
      if(op==='flash-check'){
        if(result.memoryId!==id||result.date!==date||result.model!=='deepseek-v4-flash')throw Error();
        message=result.ok===true?'DS Flash 自检通过，未写入摘要':result.code==='API_KEY_MISSING'?'请先配置 DeepSeek 密钥':'自检未通过：'+(result.code||'响应异常');
      }else if(op==='stop')message=result.stopped===true?'停止请求已受理，以任务状态为准':'未能确认停止，请查看进度';
      else if(op==='targeted'&&result.success===true&&result.job?.id)message=result.created===false?'已存在相同任务，未重复追加':'补生成已受理';
      else if(op==='start'&&result.job?.threadId===id&&result.job.id)message='生成请求已受理';
      else throw Error();
    }catch(e){locked=!e.unsubmitted;message=locked?'结果未知，先刷新核实，不要重复提交':'请求被拒绝，请检查权限或已有任务'}
    finally{writing=false}
    if(!signal.aborted&&!locked)await refresh();
    return message;
  }
  return {refresh,submit,load};
}
