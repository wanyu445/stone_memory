'use strict';
const {json,readJson}=require('../http-io');
const {runStmemBatch}=require('../cli-client');
const {readSchedule}=require('../../services/mining-schedule');
const {getMemoryContext}=require('../../config');
async function handleSchedule(req,res,url){
  res.setHeader('Cache-Control','no-store');
  const match=url.pathname.match(/^\/api\/libraries\/([^/]+)\/schedule$/);
  let id;
  try{id=decodeURIComponent(match[1]);getMemoryContext(id)}catch{return json(res,404,{error:'记忆体不存在'})}
  try{
    if(req.method==='GET')return json(res,200,readSchedule(id));
    if(req.method!=='POST')return json(res,405,{error:'不支持该操作'});
    const body=await readJson(req).catch(()=>null);
    if(!body)return json(res,422,{error:'请求格式无效'});
    const result=runStmemBatch(['schedule','change','--memory',id,'--apply'],body);
    return json(res,result.status||200,result);
  }catch{return json(res,500,{error:'无法核实计划，请重新读取'})}
}
module.exports={handleSchedule};
