const {json,readJson}=require('../http-io');
const {runStmemBatch}=require('../cli-client');
const {getMemoryContext}=require('../../config');
const {templateSnapshot}=require('../../services/prompt-resolver');

async function handleTemplates(req,res,match){
  res.setHeader('Cache-Control','no-store');
  const task=match[2];
  if(!['feelings','features'].includes(task))return json(res,422,{error:'未知提示词任务'});
  let memoryId;
  try{memoryId=decodeURIComponent(match[1]);getMemoryContext(memoryId)}catch{return json(res,400,{error:'记忆体不存在'})}
  try{
    if(req.method==='GET')return json(res,200,templateSnapshot(memoryId,task));
    if(req.method!=='POST')return json(res,405,{error:'仅支持查看、校验与保存'});
    const body=await readJson(req);
    if(typeof body?.apply!=='boolean'||!['set','reset'].includes(body.action)||
       Object.keys(body).some(k=>!['action','text','version','apply'].includes(k)))return json(res,422,{error:'提示词操作无效'});
    const {action,text,version,apply}=body;
    if(typeof version!=='string'||!version)return json(res,412,{error:'请重新读取提示词版本'});
    const result=runStmemBatch(['prompt','set','--memory',memoryId,'--task',task,'--conditional',apply?'--apply':'--validate'],{action,text,version});
    if(!result.valid)return json(res,result.status||422,{error:result.error});
    return json(res,200,result);
  }catch{return json(res,500,{error:'无法核对提示词，请重新读取'})}
}
module.exports={handleTemplates};
