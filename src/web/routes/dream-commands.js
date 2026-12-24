'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {DreamReader}=require('../../services/dream-reader');
const {DreamPreferences}=require('../../services/dream-preferences');
const {planDreamDistribution}=require('../../services/dream-policy');
const {plan}=require('../../services/dream-settings-plan');

async function generate(req,res,memoryId,{readJson,json,runStmemAsync,dreamJobs}){
  const body=await readJson(req),date=body?.date,key=body?.requestId;
  const reject=(status,code)=>json(res,status,{code,error:'请重新核对织梦日期与任务。'});
  if(typeof date!=='string'||!/^\d{4}-\d\d-\d\d$/.test(date)||Object.keys(body).some(k=>!['date','requestId'].includes(k))||
    (key!==undefined&&(typeof key!=='string'||!/^[a-zA-Z0-9_-]{8,80}$/.test(key))))return reject(422,'DREAM_INPUT');
  const last=dreamJobs.get(memoryId);
  if(last&&(last.status==='running'||key&&last.requestId===key)){
    if(last.date!==date)return reject(409,'DREAM_BUSY');
    return json(res,last.status==='running'?202:200,{success:true,reused:true,job:last});
  }
  const reader=new DreamReader();
  if(!reader.eligibleDates(memoryId).includes(date))return reject(422,'DREAM_SOURCE_NOT_READY');
  // 关闭内容开关后不可见的档案同样占用日期。不可为其重复调用模型。
  if(reader.dreamStore.listDates(memoryId).includes(date))return reject(409,'DREAM_UNAVAILABLE');
  const job={threadId:memoryId,memoryId,date,requestId:key||randomUUID(),status:'running',startedAt:new Date().toISOString(),completedAt:null,error:null};
  dreamJobs.set(memoryId,job);
  // CLI 另有跨进程生成锁、写入前查重与同日档案排他发布；不把模型错误或正文带入作业响应。
  Promise.resolve().then(()=>runStmemAsync(['dream','--memory',memoryId,'--date',date],{maxOutput:20000})).then(output=>{
    const result=JSON.parse(output);
    if(result.threadId!==memoryId||result.date!==date||!['completed','already_exists'].includes(result.status))throw Error();
    job.status='completed';job.result={status:result.status,date};
  }).catch(()=>{job.status='failed';job.error='织梦失败，请核对当日经历及模型设置。'}).finally(()=>{job.completedAt=new Date().toISOString()});
  return json(res,202,{success:true,job});
}

async function preview(req,res,memoryId,{readJson,json,publicThreadSettings}){
  publicThreadSettings(memoryId);
  const input=await readJson(req),current=new DreamPreferences().read(memoryId);
  try{
    if(input.revision!==undefined){
      const {distribution,conflict}=plan(current,input);
      return json(res,200,{...distribution,conflict});
    }
    // 旧客户端只传倍率、排除集合，沿用实际生效范围。
    return json(res,200,planDreamDistribution({multipliers:input.multipliers||current.multipliers,excludedTypes:input.excludedTypes||current.excludedTypes,nsfwEnabled:current.nsfwEnabled}));
  }catch(e){
    if(e.code==='DREAM_POLICY_CHANGED')return json(res,409,{code:e.code});
    return json(res,200,{valid:false,error:'请核对可用类型、守护和倍率。'});
  }
}

async function policy(req,res,memoryId,{readJson,json,publicThreadSettings,runStmemAsync}){
  publicThreadSettings(memoryId);
  const input=await readJson(req);
  const reject=(status,code)=>json(res,status,{code,error:'织梦策略未核对，请重新读取设置。'});
  try{plan(new DreamPreferences().read(memoryId),input)}catch(e){
    return e.code==='DREAM_POLICY_CHANGED'?reject(409,e.code):reject(422,'DREAM_POLICY_INVALID');
  }
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stmem-dream-policy-'));
  const file=path.join(dir,'policy.json');
  try{
    fs.writeFileSync(file,JSON.stringify(input),{mode:0o600,flag:'wx'});
    const result=JSON.parse(await runStmemAsync(['dream','policy','--memory',memoryId,'--batch-file',file,'--apply']));
    if(result.memoryId!==memoryId||result.applied!==true)throw Error();
    return json(res,200,result);
  }catch{return reject(502,'DREAM_POLICY_UNCONFIRMED')}
  finally{fs.rmSync(file,{force:true});fs.rmdirSync(dir)}
}
module.exports={generate,preview,policy};
