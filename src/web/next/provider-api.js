function httpProviderPort(request){
 const messages={PROBE_INPUT:'请核对模型名和服务商 ID。',PROBE_URL:'请使用有效的 HTTPS 接口地址。',PROBE_KEY:'请重新输入此服务商的密钥。',PROBE_BLOCKED:'出于安全考虑，无法访问此地址。',PROBE_TIMEOUT:'上游响应超时。',PROBE_NETWORK:'无法连接服务商，请检查地址和网络。',PROBE_REDIRECT:'服务商返回重定向，请填写最终地址。',PROBE_AUTH:'认证失败，请检查密钥或权限。',PROBE_RATE:'请求受限，请检查余额或稍后再试。',PROBE_STATUS:'上游拒绝请求，请检查地址、模型及权限。',PROBE_SIZE:'上游返回内容过大。',PROBE_RESPONSE:'上游未返回有效结果。',CONFLICT:'资料或使用情况已变化，请返回并刷新。',INPUT:'请求被拒绝，请核对资料、密钥和使用情况。'};
 async function call(action,input){
   try{return await request(action,input)}catch(e){
     const rejected=[401,403,404,405,409,422].includes(e.status);
     const text=Object.hasOwn(messages,e.code)?messages[e.code]:rejected?'请求未获批准，请核对登录和服务状态。':'未能获取服务响应，请检查连接。';
     throw Object.assign(Error(text),{rejected});
   }
 }
 return {credentials:true,probe:call,choices:()=>[],
   async list(){
     const {profiles}=await call();
     return profiles.map(p=>({...p,models:p.models.map(name=>({name,id:name})),uses:p.uses.map(u=>({...u,role:'生成摘要',modelId:p.model}))}));
   },
   write:(action,input)=>call(action,action==='set'?{...input,models:input.models.map(m=>m.name)}:input)
 };
}
function providerPort(){
 const request=window.MemoryHTTPRoutes?.profileRequest;
 const port=request?httpProviderPort(request):snapshotProviderPort();
 port.uid=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
 port.validAddress=value=>{
   try{const url=new URL(value);return (port.credentials?url.protocol==='https:':/^https?:$/.test(url.protocol))&&!/[?#\s\\]/.test(value)&&!url.username&&!url.password}catch{return false}
 };
 return port;
}
