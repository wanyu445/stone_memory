// 正式经历：单条操作按顺序落盘，独立行互不丢点击，重复提交不重发。
function createExperienceWrites(memory,port){
  const selected=new Map(),inflight=new Map();
  const validImportance=v=>Number.isInteger(v)&&v>=1&&v<=5;
  let chain=Promise.resolve();
  function pin(row,on){if(on)selected.set(String(row.id),row.revision);else selected.delete(String(row.id))}
  async function all(params,signal){
    const {rows}=await port.readPage(memory,{...params,kind:'summarySelection',page:undefined},{signal});
    if(!Array.isArray(rows)||rows.some(r=>!r.id||!r.revision))throw Error('选区版本不可用');
    return rows;
  }
  function prepare(input){
    const {confirmed,action,ids:raw,text,row,on,refs,importance}=input||{};
    const ids=Array.isArray(raw)?[...new Set(raw.map(String))]:[];
    const reject=(message,locked=false)=>({saved:[],failed:ids,message,locked});
    if(confirmed!==true||!ids.length)return {reject:reject('未提交')};
    const anchor=action==='event'||action==='retain';
    if(anchor&&(ids.length!==1||!row?.anchorRevision||typeof on!=='boolean'||(action==='retain'&&on&&!refs?.length)))return {reject:reject('请重新核对锚点和选择')};
    if(action==='edit'&&(ids.length!==1||typeof text!=='string'||!text.trim()))return {reject:reject('请检查经历正文')};
    if(action==='importance'&&(ids.length!==1||!validImportance(importance)))return {reject:reject('请选择 1 到 5 的重要度')};
    if((action==='edit'||action==='importance')&&importance!==undefined&&!validImportance(importance))return {reject:reject('请选择 1 到 5 的重要度')};
    if(!anchor&&!['edit','hide','restore','importance'].includes(action))return {reject:reject('请检查摘要操作')};
    const items=ids.map(id=>({id,revision:row&&String(row.id)===id?row.revision:selected.get(id),action,
      ...(action==='edit'?{text}:{}),...(importance!==undefined?{importance}:{})}));
    if(items.some(i=>!i.revision))return {reject:reject('版本不可用，请刷新后核对',true)};
    return {input:{action,ids,text,row,on,refs,importance,items},anchor};
  }
  async function readRow(id){
    try{
      const result=await port.readPage(memory,{kind:'summaries',focusId:String(id)});
      if(!Array.isArray(result?.rows))return null;
      return result.rows.find(r=>String(r.id)===String(id))||null;
    }catch{return null}
  }
  async function execute(planned){
    const {action,ids,row,on,refs,items}=planned.input,anchor=planned.anchor;
    const reject=(message,locked=false)=>({saved:[],failed:ids,message,locked});
    let result;
    try{
      result=anchor?await port.pin(memory,{id:row.id,revision:row.revision,anchorRevision:row.anchorRevision,type:action,enabled:on,...(refs?{messageIds:refs}:{})}):await port.revise(memory,items);
    }catch(error){
      if(error.unsubmitted)return reject('提交被拒绝，请核对输入和权限');
      const fresh=ids.length===1?await readRow(ids[0]):null;
      return fresh?{saved:[],failed:ids,row:fresh,locked:false,unknown:true,message:'提交结果未确认，已重新读取当前状态，不会自动重试'}:
        reject('提交结果未知，请重新加载核对，不要重复提交',true);
    }
    const {saved,failed}=result||{},returned=Array.isArray(saved)&&Array.isArray(failed)?[...saved,...failed]:[];
    if(!result||result.memoryId!==memory.id||returned.length!==ids.length||new Set(returned).size!==ids.length||returned.some(id=>!ids.includes(id))){
      const fresh=ids.length===1?await readRow(ids[0]):null;
      return fresh?{saved:[],failed:ids,row:fresh,locked:false,unknown:true,message:'提交结果未确认，已重新读取当前状态，不会自动重试'}:
        reject('提交结果未知，请重新加载核对，不要重复提交',true);
    }
    for(const id of returned)selected.delete(id);
    let fresh=saved.length&&ids.length===1?await readRow(ids[0]):null,calendar,calendarFailed=false;
    if(anchor&&saved.length){
      try{calendar=await port.readPage(memory,{kind:'calendar'})}
      catch{calendarFailed=true}
    }
    if(failed.length&&ids.length===1&&!fresh)fresh=await readRow(ids[0]);
    let locked=false;
    if(failed.length)locked=!fresh;
    if(saved.length&&!fresh){locked=true}
    let message=`已保存 ${saved.length} 条`+(failed.length?`，${failed.length} 条冲突或已移除，请核对后重试`:'');
    if(saved.length&&!fresh)message='已保存，但刷新失败，请重新加载核对';
    if(calendarFailed)message='已保存，但统计刷新失败，请重新加载核对';
    return {saved,failed,row:fresh,calendar,locked,message};
  }
  function submit(input){
    const planned=prepare(input);
    if(planned.reject)return Promise.resolve(planned.reject);
    const {items,action,ids,text,on,refs,importance}=planned.input;
    const key=JSON.stringify({action,ids,text,on,refs,importance,revisions:items.map(i=>i.revision)});
    if(inflight.has(key))return inflight.get(key);
    const task=chain.then(()=>execute(planned)).finally(()=>inflight.delete(key));
    inflight.set(key,task);chain=task.catch(()=>{});
    return task;
  }
  return {remote:true,rows:()=>[],pin,all,submit,get busy(){return inflight.size>0}};
}
