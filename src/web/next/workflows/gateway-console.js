const gatewayWrites=new Set();
function gatewayConsole(id,port,signal){
 let data=null,busy=false,secret=null,locked=true;
 signal.addEventListener('abort',()=>{secret=null},{once:true});
 const state=()=>({data,busy,secret,locked});
 async function read(){
  const value=await port(id,'status',undefined,signal);
  if(!Array.isArray(value?.connection?.endpoints)||!value.delivery)throw Error('网关状态格式不完整');
  if(!signal.aborted){data=value;locked=false}
 }
 async function act(action,input={}){
  if(signal.aborted||busy)return '';
  if(action!=='status'&&locked)return '请先刷新状态。';
  if(action!=='status'&&gatewayWrites.has(id))return '该记忆体仍有操作在处理，请稍后刷新状态。';
  busy=true;let acknowledged=false,writing=false;
  try{
   if(action==='status'){await read();return '状态已刷新。'}
   const {revision,endpoints}=data.connection;
   let payload;
   if(action==='create'&&input.label?.trim()&&['host','proxy'].includes(input.mode))payload={label:input.label.trim(),mode:input.mode,expectedRevision:revision};
   if(['toggle','rotate'].includes(action)&&input.confirmed){
    const row=endpoints.find(row=>row.id===input.endpointId);
    if(row)payload={endpointId:row.id,expectedRevision:revision,...(action==='toggle'?{enabled:!row.enabled}:{})};
   }
   if(action==='retry'&&input.confirmed&&Number(data.pendingTotal??data.delivery.pendingImports)>0)payload={};
   if(!payload)return '操作未提交，请检查输入。';
   locked=true;writing=true;gatewayWrites.add(id);
   const result=await port(id,action,payload);
   acknowledged=true;
   if(!signal.aborted&&['create','rotate'].includes(action)&&typeof result?.token==='string')secret=result.token;
   if(!signal.aborted)await read();
   if(action==='retry')return Number(data.pendingTotal??data.delivery.pendingImports)>0?'仍有待补录对话，请核对当前状态。':'已核对，目前没有待补录对话。';
   return '已更新。';
  }catch(error){
   locked=true;
   if(action==='status')return '读取网关状态失败，请刷新。';
   if(acknowledged)return '已受理，但刷新失败；请重新查询，不要重复提交。';
   if(error.unsubmitted||[400,401,403,404,409,422].includes(error.status))return '操作未完成，请刷新状态后核对。';
   return '提交结果未知，请先刷新核对，不要重复提交。';
  }finally{if(writing)gatewayWrites.delete(id);busy=false}
 }
 return {state,act,closeSecret:()=>{secret=null}};
}
