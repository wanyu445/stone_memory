// 只接受服务声明的同端口 IPv4 地址，不把任意外部链接或查询串展示给用户。
function createAccessWorkflow(read){
 return async signal=>{
   if(!read)return {state:'unavailable'};
   try{
     const result=await read(signal);
     if(typeof result?.enabled!=='boolean')throw Error();
     if(!result.enabled)return {state:'disabled'};
     if(!result.authenticationEnabled)return {state:'insecure'};
     const {port,urls}=result;
     if(!Number.isInteger(port)||port<1||port>65535||!Array.isArray(urls))throw Error();
     const addresses=urls.filter(url=>{
       const match=typeof url==='string'&&/^http:\/\/(\d{1,3}(?:\.\d{1,3}){3}):(\d+)\/?$/.exec(url);
       return match&&Number(match[2])===port&&match[1].split('.').every(n=>String(+n)===n&&+n<=255)&&! /^(0|127)\./.test(match[1]);
     });
     return {state:addresses.length?'enabled':'empty',port,addresses:[...new Set(addresses)]};
   }catch{return {state:'failed'}}
 };
}
