const {snapshot}=require('../../services/rule-store');
const {getMemoryContext}=require('../../config');
const {json,readBody}=require('../http-io');
const {runStmemBatch}=require('../cli-client');


async function handleRules(req,res,url){
  const match=url.pathname.match(/^\/api\/libraries\/([^/]+)\/rules(?:\/([^/]+)(?:\/(enable|disable))?)?$/);
  if(!match)return json(res,404,{error:'规则接口不存在'});
  const memoryId=decodeURIComponent(match[1]);
  try{getMemoryContext(memoryId)}catch{return json(res,400,{error:'记忆体不存在'})}
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method==='GET'&&!match[2]){
    const {rows,etag}=snapshot(memoryId);
    res.setHeader('ETag',etag);
    res.setHeader('X-Rule-Preconditions','collection-v1');
    // 预览代理会过滤 ETag 等响应头，正文里带版本，页面才能继续走条件写。
    return json(res,200,{rows,version:etag});
  }
  const action=!match[2]?(req.method==='POST'?'import':req.method==='PUT'?'update':null):
    match[3]?(req.method==='POST'?match[3]:null):req.method==='DELETE'?'delete':null;
  if(!action)return json(res,405,{error:'规则操作无效'});
  const expected=req.headers['if-match'];
  if(!/^"[0-9a-f]{64}"$/.test(expected||''))return json(res,412,{error:'请重新读取规则版本'});
  let name,content;
  const encoded=req.headers['x-file-name'];
  if(!match[2] && encoded===undefined && /^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||'')){
    // 代理可能过滤自定义请求头。JSON 中的名称是原始文本，不再解码。
    try{({name,content}=JSON.parse((await readBody(req)).toString('utf8')))}
    catch{return json(res,422,{error:'规则 JSON 格式无效'})}
  }else{
    try{name=decodeURIComponent(match[2]||encoded||'')}
    catch{return json(res,422,{error:'规则名无效'})}
    if(!match[2])content=(await readBody(req)).toString('utf8');
  }
  const result=runStmemBatch(['rules',action,'--memory',memoryId,'--apply'],{expected,name,content});
  if(result.success!==true)return json(res,result.status||500,{error:result.error||'无法确认规则保存结果'});
  res.setHeader('ETag',result.etag);
  return json(res,200,result);
}
module.exports={handleRules};
