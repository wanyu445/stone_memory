// 只保存脱敏清单和固定目标；探测、保存与分配是三个独立意图。
function createProviderWorkflow(port,memoryId){
 let rows=[],busy=false,uncertain=false;
 const credentials=port.credentials;
 function safe(text){
   const value=String(text??'').trim();
   if(/(?:\bsk-[\w-]{10,}|\bbearer\s+|api[_-]?key\s*[:=]|[\x00-\x1f])/i.test(value))throw Error('名称和地址中不能包含密钥或控制字符。');
   return value;
 }
 async function list(){
   const next=await port.list();
   if(!Array.isArray(next))throw Error('无法读取服务商清单。');
   rows=next;uncertain=false;return rows;
 }
 function endpoint(p,input){
   const id=safe(input.id??p?.id),baseUrl=safe(input.baseUrl);
   if(!/^[a-zA-Z0-9._:-]+$/.test(id))throw Error('请填写服务商 ID，只使用英文、数字、点、横线、下划线或冒号。');
   if(p&&p.id!==id)throw Error('服务商 ID 已变化，请重新选择。');
   if(!p&&rows.some(x=>x.id===id))throw Error('此 ID 已存在，请从列表打开原配置。');
   if(!port.validAddress(baseUrl))throw Error('请填写有效的接口地址，不含账号、查询参数或片段。');
   const key=input.key?.trim();
   if(input.clearKey&&key)throw Error('不能同时填写和清除密钥。');
   if(p?.hasKey&&p.baseUrl!==baseUrl&&!key&&!input.clearKey)throw Error('地址已更改，请重新输入密钥或明确清除。');
   return {id,baseUrl,...(key?{key}:{})};
 }
 async function run(action,p,input={}){
   if(busy)throw Error('正在处理，请稍候。');
   if(uncertain)throw Error('请先刷新并核对清单。');
   if(p&&!rows.includes(p))throw Error('资料已更新，请重新选择。');
   busy=true;
   try{
     let payload;
     if(action==='models'||action==='test'){
       const request=endpoint(p,input);
       if(!credentials||input.clearKey||(!request.key&&!p?.hasKey))throw Error('请先填写 API Key。');
       if(action==='test'){
         request.model=safe(input.model);if(!request.model)throw Error('请先选择或填写模型。');
       }
       const result=await port.probe(action,request);
       if(action==='models'){
         if(!Array.isArray(result?.models)||!result.models.length)throw Error('未返回可选模型，可手动填写。');
         return [...new Set(result.models.map(safe).filter(Boolean))];
       }
       if(result?.ok!==true||!result.model)throw Error('未收到有效的模型回答。');
       return safe(result.model);
     }
     if(action==='assign'){
       if(!memoryId||!credentials||p&&(!p.hasKey||!p.model))throw Error('该模型暂不可用。');
       payload={memoryId,role:'miner',id:p?.id??null,model:p?.model,revision:p?.revision};
     }else if(action==='delete'){
       if(!p||p.uses.length||p.protectedCount)throw Error('该服务商仍有引用或使用情况不完整。');
       payload={id:p.id,revision:p.revision};
     }else if(action==='set'){
       const name=safe(input.name),model=safe(input.model);
       if(!name||rows.some(x=>x!==p&&x.name.normalize().toLowerCase()===name.normalize().toLowerCase()))throw Error('请填写不重复的服务商名称。');
       if(credentials&&!model)throw Error('请选择或填写实际使用的模型。');
       const models=input.models.map(m=>({id:m.id,name:safe(m.name)}));
       if(models.some(m=>!m.name)||new Set(models.map(m=>m.name)).size!==models.length)throw Error('模型名为空或重复。');
       if(model&&!models.some(m=>m.name===model))models.push({id:port.uid(),name:model});
       payload={...endpoint(p,input),name,models,model,revision:p?.revision??null,clearKey:!!input.clearKey};
     }else throw Error('不支持此操作。');
     try{
       const result=await port.write(action,payload);
       if(result?.applied!==true||result.id!==payload.id||(action==='assign'&&result.memoryId!==memoryId))throw Error();
     }catch(error){
       if(error.rejected||!credentials)throw error;
       uncertain=true;return {reload:true,message:'提交结果未知，请只刷新清单核对。'};
     }
     try{await list()}catch{uncertain=true;return {reload:true,message:'已保存，但清单读取失败，请只刷新清单。'}}
     return {rows,id:payload.id};
   }finally{busy=false}
 }
 return {list,run,credentials};
}
