// 页面卸载、切换目标或修改参数立即撤销旧试算，不重放写请求。
function injectionStrategy(id,port,signal){
 let row,plan,busy=false,epoch=0;
 const invalidate=()=>{epoch++;plan=null};
 const matches=(a,b)=>a&&b&&['windowDays','toolPairs','summaryLimit','minImportance','watermark'].every(k=>a[k]===b[k]);
 async function read(bindingId=null){
  invalidate();row=null;const version=epoch;
  const data=await port(id,null,bindingId,signal);
  if(signal.aborted||version!==epoch||data.memoryId!==id||data.bindingId!==bindingId||!data.revision||!Array.isArray(data.bindings))throw Error('目标已变化，请刷新');
  row=data;return row;
 }
 async function act(action,bindingId,policy,page=1){
  if(busy||signal.aborted||!row||row.bindingId!==bindingId)throw Error('请重新读取窗口');
  const binding=row.bindings.find(b=>b.bindingId===bindingId),previous=plan;
  invalidate();const version=epoch;
  let input={action,bindingId,policy};
  if(action==='threshold')input={action:'save',bindingId,dshThreshold:policy};
  if(input.action==='save')input.revision=row.revision;
  else {
   if(!['queue','apply'].includes(binding?.mode))throw Error('当前窗口不支持此操作');
   if(action==='preview')input.page=page;
   else if(action==='execute'&&previous?.bindingId===bindingId&&matches(previous.policy,policy))input={...input,fingerprint:previous.fingerprint,confirmed:true};
   else throw Error('请重新预览');
  }
  busy=true;
  try{
   const result=await port(id,input,bindingId);
   if(signal.aborted||version!==epoch||result.memoryId!==id||result.bindingId!==bindingId)throw Error('目标已变化，请刷新');
   if(action==='preview'){
    if(result.mode!==binding.mode||!result.fingerprint||!matches(result.policy,policy)||!result.stats||page>1&&previous?.fingerprint!==result.fingerprint)throw Error('窗口已变化，请重新预览');
    plan=result;return result;
   }
   if(input.action==='save'){
    try{return await read(bindingId)}catch{throw Error('策略已保存，但回读失败，请刷新核对')}
   }
   return result;
  }finally{busy=false}
 }
 return {read,act,invalidate};
}
function memoryDelivery(id,port,signal,kind){
 let version=0,plan,busy=false;
 const invalidate=()=>{version++;plan=null};
 async function request(op,input){
  const v=version,result=await port(id,op,input,signal);
  if(signal.aborted||version!==v||result.memoryId!==id)throw Error('目标已变化');
  return result;
 }
 async function preview(settings){
  invalidate();const data=await request(kind==='pack'?'pack':'preview',{settings});
  if(!data.stats||!data.planHash||!Array.isArray(data.messages)||data.messages.some(m=>typeof m.content!=='string')||kind==='pack'&&data.stats.retainedMessages)throw Error('无法核实预览');
  plan={settings,planHash:data.planHash};return data;
 }
 async function save(){
  if(kind!=='gateway'||!plan||busy||signal.aborted)throw Error('请先预览');
  const input=plan;invalidate();busy=true;
  try{
   const result=await request('apply',input);
   if(!result.applied)throw Error('未能核实保存结果');
   try{return await request('status')}catch{throw Error('已提交，回读失败，请重新打开核对')}
  }finally{busy=false}
 }
 return {preview,invalidate,save,status:()=>request('status')};
}
function trimSession(id,port,signal,bindingId,policy){
 const {windowDays,toolPairs}=policy;
 let source,ready,busy=false,spent=false;
 const messages=new Set(),tools=new Set();
 async function run(input){
  if(spent||busy||signal.aborted)throw Error('请重新读取目标窗口');
  busy=true;
  try{
   const data=await port(id,input,signal);
   if(signal.aborted||data.bindingId!==bindingId)throw Error('窗口不一致');
   return data;
  }finally{busy=false}
 }
 async function list(page,toolPage){
  ready=null;const result=await run({binding:bindingId,windowDays,toolPairs,page,toolPage});
  if(!result.fingerprint||source&&source!==result.fingerprint){spent=true;throw Error('窗口已变化，请放弃选区并重新打开')}
  source=result.fingerprint;return result;
 }
 function choose(type,key,checked){ready=null;const set=type==='tools'?tools:messages;checked?set.add(key):set.delete(key)}
 const selected=()=>({bindingId,windowDays,toolPairs,excludedMessages:[...messages],excludedTools:[...tools]});
 async function preview(){
  ready=null;if(!source||!messages.size&&!tools.size)throw Error('请勾选要永久移除的内容');
  const result=await run({...selected(),action:'preview',fingerprint:source});
  if(!result.fingerprint||!result.stats)throw Error('裁剪预览不完整');
  ready=result.fingerprint;return result;
 }
 async function apply(){
  if(!ready)throw Error('请先预览裁剪影响');
  const input={...selected(),action:'apply',fingerprint:ready,confirmed:true};ready=null;
  try{return await run(input)}finally{spent=true}
 }
 return {list,choose,preview,apply,messages,tools};
}
