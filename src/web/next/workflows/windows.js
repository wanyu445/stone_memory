// 预览只属于一个库、窗口、动作及批次，变更选择或开始提交立即作废。
function createWindowWorkflow(memoryId,port){
 let data,plan,generation=0,writing=false;
 const cancel=()=>{plan=null;generation++};
 const stale=()=>Error('目标已变化，请刷新后重试。');
 async function list(signal){
   if(writing)throw Error('请等待操作完成。');
   cancel();data=null;const version=generation;
   const result=await port.request(memoryId,'',null,signal);
   if(version!==generation||signal?.aborted||result.memoryId!==memoryId||!Array.isArray(result.bindings))throw stale();
   data=result;return data;
 }
 function actions(item){
   if(!data?.bindings.includes(item)||item.readOnly||port.readOnly)return [];
   const primary=data.primaryBindingId===item.id;
   return [...(!primary&&item.enabled!==false&&item.mode!=='import_only'?['primary']:[]),...(item.mode!=='import_only'?[item.enabled?'disable':'enable']:[]),
     ...(['host','direct','queue'].includes(item.rebuildMode)?['rebuild']:[]),...(item.canImport?['import']:[]),
     ...(!primary?['remove']:[])];
 }
 async function preview(bindingId,action,batchId,signal){
   if(writing)throw stale();cancel();const version=generation;
   const item=data?.bindings.find(b=>b.id===bindingId);
   if(!item||item.readOnly||port.readOnly)throw stale();
   if(action==='revert'?(!batchId||!item.batches?.some(b=>b.id===batchId&&b.status==='applied')):(!actions(item).includes(action)||batchId))throw stale();
   if(action==='rebuild'&&item.rebuildMode==='host')return {rebuildMode:'host'};
   const intent={bindingId,action,...(batchId?{batchId}:{})};
   const next=await port.request(memoryId,'plan',intent,signal);
   if(version!==generation||signal?.aborted||!next.token||next.memoryId!==memoryId||next.bindingId!==bindingId||next.action!==action||batchId&&next.batchId!==batchId)throw stale();
   if(action==='rebuild'&&next.rebuildMode!==item.rebuildMode)throw stale();
   plan={intent,token:next.token,mode:next.rebuildMode};return next;
 }
 async function apply(signal){
   if(!plan||writing||signal?.aborted)throw stale();
   const {intent,token,mode}=plan;cancel();writing=true;data=null;
   try{
     const result=await port.request(memoryId,'apply',{...intent,token},signal);
     if(!result.applied||result.memoryId!==memoryId||result.action!==intent.action||result.bindingId!==intent.bindingId||intent.batchId&&result.batchId!==intent.batchId)throw stale();
     if(intent.action==='rebuild'&&(result.rebuildMode!==mode||!!result.queued!==(mode==='queue')))throw stale();
     return result;
   }catch(e){if(e.rejected)throw e;throw Error('提交结果未确认，请刷新核对，不要重复提交。')}
   finally{writing=false;port.invalidate?.(memoryId)}
 }
 return {list,actions,preview,apply,cancel,readOnly:!!port.readOnly};
}
