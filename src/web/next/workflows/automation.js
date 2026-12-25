function createAutomationWorkflow(id,port){
 const keys=['archive','miner','compression'];
 let current=null,busy=false;
 const valid=row=>row&&typeof row.memoryId==='string'&&typeof row.running==='boolean'&&typeof row.enabled==='boolean';
 async function read(signal){
   current=null;
   const result=await port.read(id,signal);
   if(!port.snapshot){
     if(id?(!valid(result)||result.memoryId!==id):
       (typeof result?.supervisor?.running!=='boolean'||!Array.isArray(result.workers)||!result.workers.every(valid)))throw Error('状态不完整');
   }
   if(id&&!keys.every(k=>typeof result?.modules?.[k]==='boolean'))throw Error('设置不完整');
   current=result;return result;
 }
 async function run(signal,change){
   if(busy||signal?.aborted)return;
   if(change&&(!id||!current||current.readOnly||port.snapshot||!keys.includes(change.module)||typeof change.enabled!=='boolean'))throw Error('不能修改该设置');
   busy=true;
   try{
     let saved=false,startFailed=false;
     if(change){
       try{
         const reply=await port.write(id,{module:change.module,enabled:change.enabled},signal);
         saved=reply?.applied===true&&reply.memoryId===id;startFailed=!!reply?.startFailed;
       }catch{} // 写入结果可能未知。仅重新读取，不重放。
     }
     if(signal?.aborted)return;
     let data;
     try{data=await read(signal)}catch{throw Error(change?'未能核对提交结果，请刷新查看，勿重复提交。':'无法读取后台状态，请检查连接或登录状态。')}
     let message='';
     if(change){
       if(!saved)message='未确认保存成功，以下为重新读取的设置。';
       else if(data.modules[change.module]!==change.enabled)message='设置已变化，以下为服务返回的最新值。';
       else message=startFailed?'设置已保存，但未能启动后台服务。':'设置已保存。';
     }
     return {data,message,warning:!!change&&(!saved||startFailed||data.modules[change.module]!==change.enabled)};
   }finally{busy=false}
 }
 return {run,snapshot:!!port.snapshot};
}
