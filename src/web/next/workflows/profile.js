// 记忆体资料固定当前目标；写入后核对真实配置，未知结果只回读，不自动重放。
function createProfileWorkflow(port,target){
 const id=target?.id;
 const genders=['unspecified','female','male'],scenarios=['accompany','coding','study','life-supervision'];
 let busy=false,saved=null,unknown=false;
 const clean=fields=>{
  const label=String(fields?.label??'').trim();
  const aiName=String(fields?.aiName??'').trim();
  const userName=String(fields?.userName??'').trim();
  const userGender=String(fields?.userGender||'unspecified');
  const scenario=String(fields?.scenario||'');
  if(!label)throw Error('请输入名称');
  if(!aiName||!userName)throw Error('请填写双方名字');
  if(!genders.includes(userGender))throw Error('请选择用户性别');
  if(!scenarios.includes(scenario))throw Error('请选择场景');
  return {label,aiName,userName,userGender,scenario};
 };
 const fromConfig=data=>({
  label:String(data?.libraryName||''),aiName:String(data?.ai||''),userName:String(data?.user||''),
  userGender:String(data?.userGender||'unspecified'),scenario:String(data?.scenario||'')
 });
 const same=(a,b)=>['label','aiName','userName','userGender','scenario'].every(key=>a?.[key]===b?.[key]);
 async function read(){
  if(!id)throw Error('未指定目标记忆体');
  const data=await port.read();
  if(data?.memoryId!==id)throw Error('记忆体不一致，请刷新清单');
  return fromConfig(data);
 }
 async function submit(fields){
  if(!id)throw Error('未指定目标记忆体');
  if(busy)throw Error('正在保存，请稍候');
  const input=clean(fields);
  busy=true;
  try{
   if(unknown)return {saved:false,verified:false,unknown:true,message:'上次提交结果未知，请刷新页面核对，本次不会再次写入。'};
   if(!saved||!same(saved,input)){
    let response;
    try{response=await port.save({libraryName:input.label,ai:input.aiName,user:input.userName,userGender:input.userGender,scenario:input.scenario})}
    catch(error){if(error.unsubmitted)throw error;}
    let fresh=null;
    if(response){
     const config=response.config;
     if(response.success===true&&config?.memoryId===id){
      const got=fromConfig(config);
      if(same(got,input))fresh=got;

     }
    }
    if(!fresh){
     try{fresh=await read()}
     catch{
      unknown=true;
      return {saved:false,verified:false,unknown:true,message:'提交结果未知，请刷新页面核对，本次不会自动重试。'};
     }
     if(!same(fresh,input))return {saved:false,verified:false,fields:fresh,message:'保存未确认，已重新读取正式资料，请核对后再试。'};
    }
    saved=fresh;
    port.invalidate?.();
   }
   let rows;
   try{rows=await port.list()}
   catch{return {saved:true,verified:true,fields:saved,retry:true,message:'资料已保存，但清单刷新失败，请刷新核对，勿重复提交。'}}
   if(!Array.isArray(rows))return {saved:true,verified:true,fields:saved,retry:true,message:'资料已保存，但清单格式异常，请刷新核对。'};
   const row=rows.find(item=>item.id===id);
   if(!row)return {saved:true,verified:true,fields:saved,retry:true,message:'资料已保存，但清单中未找到该记忆体，请刷新核对。'};
   if(row.label!==saved.label||String(row.aiName||'')!==saved.aiName||String(row.userName||'')!==saved.userName)
    return {saved:true,verified:false,fields:saved,retry:true,message:'资料已保存，但清单尚未同步，请刷新核对。'};
   return {saved:true,verified:true,fields:saved,rows,message:'资料已保存'};
  }finally{busy=false}
 }
 return {read,submit};
}
