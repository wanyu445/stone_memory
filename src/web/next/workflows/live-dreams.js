// 每库一个进行中的流程。离页只停轮询，不取消已发出的写；回页先核对任务与档案。
function createLiveDreams(port,{schedule=setTimeout,cancel=clearTimeout}={}){
  const active=['accepted','queued','running'];
  let state={phase:'loading',rows:[],eligible:[],day:''},timer,listener,busy=false,pending,editing=false,autoBusy=false,autoWritable=false,epoch=0;
  const rejected=e=>[400,403,404,409,422].includes(e?.status);
  function publish(patch){
    state={...state,...patch};
    state.canStart=!busy&&!editing&&!pending&&['idle','completed','failed','rejected'].includes(state.phase);
    cancel(timer);
    if(listener&&!busy&&active.includes(state.phase))timer=schedule(query,2000);
    listener?.(state);return state;
  }
  async function query(){
    if(busy||editing)return state;
    busy=true;cancel(timer);
    const issued=epoch;
    let patch;
    try{
      const {task,...archive}=await port.archive(state.rows);
      const has=day=>archive.rows.some(r=>r.date===day);
      let phase=task?.phase||'idle',day=task?.day||'';
      if(pending&&has(pending.day)){
        if(!active.includes(phase)){day=pending.day;phase='completed'}
        pending=null;
      }else if(pending&&(!task||day!==pending.day||pending.key&&pending.key!==task.key||pending.previous&&pending.previous===task.key)){
        phase='unknown';day=pending.day;
      }
      if(active.includes(phase))pending=task;
      if(phase==='failed')pending=null;
      if(phase==='completed'&&!has(day)&&pending)phase='refreshFailed';
      else if(phase==='completed'&&!has(day))phase='idle'; // 当前内容范围不可见的历史任务
      if(phase==='completed'&&state.phase!=='completed')port.invalidate();
      const missing=new Set(archive.missing);
      const available=archive.eligible.filter(d=>!has(d)&&(!archive.missing||!archive.rows.length||d<archive.rows[0].date||missing.has(d))).sort().reverse();
      patch={...archive,available,phase,day:phase==='idle'?'':day,key:task?.key};
    }catch{patch={phase:state.phase==='refreshFailed'?'refreshFailed':pending?'unknown':'readFailed',rows:[]}}
    busy=false;
    if(issued!==epoch)return listener?query():state;
    return publish(patch);
  }
  async function start(day){
    if(!state.canStart||busy||editing||!state.available?.includes(day)||state.rows.some(r=>r.date===day))return state;
    busy=true;pending={day,previous:state.key};publish({phase:'submitting',day});
    try{
      pending=await port.submit(day);busy=false;
      return publish({phase:'accepted',day:pending.day});
    }catch(e){
      busy=false;
      if(rejected(e)){pending=null;return publish({phase:'rejected'})}
      publish({phase:'unknown'});return query();
    }
  }
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const fields=['nsfwEnabled','multipliers','excludedTypes','oneShot'];
  function changes(base,draft){
    const keys=fields.filter(k=>!same(base[k],draft[k]));
    // 先启用新类型，关闭则交给服务在最后校验、清除不再允许的牵引。
    if(base.nsfwEnabled&&!draft.nsfwEnabled){
      keys.push(keys.shift());
      if(!draft.oneShot&&base.oneShot.includes('erotic'))keys.splice(keys.indexOf('oneShot'),1);
    }
    return [...keys.map(k=>[k,draft[k]]),...Object.keys(base.prompts).filter(k=>(draft.nsfwEnabled||!k.includes('erotic'))&&draft.prompts[k]!==base.prompts[k]).map(k=>[k,draft.prompts[k]??null])];
  }
  async function savePreferences(base,draft){
    if(editing||busy||pending)return 'busy';
    editing=true;publish({});
    let sent=false,saved=false,checking=false,result='readFailed';
    try{
      const current=await port.preferences();
      if(base.revision!==current.revision||fields.some(k=>!same(base[k],current[k]))||current.pinVersion!==base.pinVersion||Object.keys(base.prompts).some(k=>base.prompts[k]!==current.prompts[k]||base.custom[k]!==current.custom[k]))return 'conflict';
      const updates=changes(base,draft);
      const batch=base.revision&&updates.some(([key])=>fields.includes(key))?
        [['policy',{...draft,revision:base.revision}],...updates.filter(([key])=>!fields.includes(key))]:updates;
      for(const [key,value] of batch){sent=true;await port.write(key,value);saved=true}
      checking=true;
      const actual=await port.preferences();
      result=updates.every(([k,v])=>fields.includes(k)?same(actual[k],v):v===null?!actual.custom[k]:actual.prompts[k]===v)?'saved':'conflict';
    }catch(e){result=!sent?'readFailed':checking?'refreshFailed':saved?'partial':rejected(e)?'rejected':'unknown'}
    finally{
      editing=false;
      if(sent){
        port.invalidate();publish({rows:[],phase:'loading'});
        const refreshed=await query();
        if(result==='saved'&&refreshed.phase==='readFailed')result='refreshFailed';
      }else publish({});
    }
    return result;
  }
  async function automatic(value){
    if(autoBusy)return;
    if(typeof value==='boolean'&&!autoWritable)return {enabled:state.enabled,disabled:true,note:'自动织梦仅供查看。'};
    autoBusy=true;autoWritable=false;
    let note='';
    try{
      if(typeof value==='boolean'){
        try{const receipt=await port.setAutomatic(value);note=receipt.startFailed?'设置已保存，但后台启动失败。':'已提交。'}catch{note='未确认保存，以下为重新读取的状态。'}
        port.invalidate();
      }
      const r=await port.automatic();
      if(typeof r.modules?.dream!=='boolean')throw Error();
      autoWritable=!r.readOnly;
      return {enabled:r.modules.dream,disabled:!!r.readOnly,note:note+(r.readOnly?'当前库只读。':r.running?'后台运行中。':'后台未运行。')};
    }catch{return {enabled:state.enabled,disabled:true,note:value===undefined?'独立自动织梦接口不可用，仅供查看。':'开关结果待核对，请重开设置。'}}
    finally{autoBusy=false}
  }
  return {start,query,automatic,savePreferences,preferences:port.preferences,preview:port.preview,
    subscribe(fn){
      epoch++;listener=fn;fn(state);query();
      return ()=>{
        if(listener!==fn)return;
        epoch++;listener=null;cancel(timer);state={...state,rows:[],canStart:false};
      };
    }
  };
}
if(typeof module!=='undefined')module.exports=createLiveDreams;
