'use strict';
const fs=require('node:fs');
const crypto=require('node:crypto');
const store=require('./store');
const protocol=require('./chat-protocol');
const {listMemoryIds}=require('../../../src/config');
const inflight=new Set();
function json(res,status,value){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));}
async function body(req){const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>32*1024*1024)throw new Error('request_too_large');chunks.push(chunk);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
function session(req,endpoint){const id=req.headers['x-conversation-id'];if(typeof id!=='string'||!/^[A-Za-z0-9._:-]{1,80}$/u.test(id))throw new Error('conversation_id_required');return endpoint.id+':'+id;}
function resolve(id,runtime,endpointId,token){
  for(const memoryId of listMemoryIds()){
    const ctx=runtime.context(id,memoryId);
    const endpoint=store.read(ctx).endpoints.find(row=>row.id===endpointId);
    if(endpoint&&endpoint.enabled&&store.authenticates(endpoint,token))return {ctx,endpoint};
  }
  return null;
}
function save(ctx,file,value){return ctx.runCore(['adapter',ctx.id,'turn-save','--memory',ctx.memoryId,'--apply'],{key:file.slice(5,-5),turn:value});}
function sendCompletion(res,response,stream){
  if(!stream)return json(res,200,response);
  if(!res.headersSent)res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
  const choice=response.choices[0];
  const delta={...choice.message};
  if(delta.tool_calls)delta.tool_calls=delta.tool_calls.map((call,index)=>({...call,index}));
  res.write('data: '+JSON.stringify({id:response.id,object:'chat.completion.chunk',created:response.created,model:response.model,choices:[{index:0,delta,finish_reason:null}]})+'\n\n');
  res.write('data: '+JSON.stringify({id:response.id,object:'chat.completion.chunk',created:response.created,model:response.model,choices:[{index:0,delta:{},finish_reason:choice.finish_reason}],usage:response.usage})+'\n\n');
  res.end('data: [DONE]\n\n');
}
async function handle(req,res,url,{id,runtime}){
  const match=url.pathname.match(/^\/adapter-gateway\/[^/]+\/([a-f0-9-]{36})(\/.*)$/u);
  if(!match)return json(res,404,{error:{code:'not_found'}});
  const token=/^Bearer ([^\s]+)$/iu.exec(req.headers.authorization || '')?.[1];
  if (!token) return json(res,401,{error:{code:'invalid_gateway_key'}});
  const found=resolve(id,runtime,match[1],token);
  if(!found)return json(res,401,{error:{code:'invalid_gateway_key'}});
  const {ctx,endpoint}=found;
  const route=match[2];
  const core=(action,input)=>ctx.runCore(['gateway',action,'--memory',ctx.memoryId,'--apply'],input);
  if(req.method==='GET'&&route==='/v1/models')return json(res,200,{object:'list',data:endpoint.mode==='proxy'?[{id:'sm-claude',object:'model',owned_by:'memory-gateway'}]:[]});
  if(req.method!=='POST')return json(res,405,{error:{code:'method_not_allowed'}});
  let lock,heartbeat;
  try{
    const input=await body(req),sid=session(req,endpoint);
    if(endpoint.mode==='host'){
      const action={'/memory/prepare':'prepare','/memory/complete':'complete','/memory/fail':'fail'}[route];
      if(!action)return json(res,404,{error:{code:'not_found'}});
      return json(res,200,core(action,{...input,session:sid,host:'adapter-host'}));
    }
    if(route!=='/v1/chat/completions')return json(res,404,{error:{code:'not_found'}});
    const userIndex=protocol.validate(input);
    ctx.runCore(['adapter',ctx.id,'cleanup','--memory',ctx.memoryId,'--apply'],{});
    // Identity includes tool definitions and generation settings, not only text.
    const {stream,stream_options,...identity}=input;
    const fingerprint=store.hash(JSON.stringify([sid,identity]));
    const explicit=req.headers['x-request-id'];
    if(explicit!==undefined&&(typeof explicit!=='string'||!/^[A-Za-z0-9._:-]{1,128}$/u.test(explicit)))throw new Error('invalid_request_id');
    const cacheKey=store.hash(JSON.stringify([sid,explicit||fingerprint]));
    const lockKey=ctx.memoryId+':'+cacheKey;
    if(inflight.has(lockKey))return json(res,409,{error:{code:'request_in_progress'}});
    lock=lockKey;
    inflight.add(lock);
    const file='turn-'+cacheKey+'.json';
    const target=ctx.resolveDataPath(file);
    let turn=fs.existsSync(target)?JSON.parse(fs.readFileSync(target,'utf8')):null;
    if(turn&&turn.fingerprint!==fingerprint)throw new Error('request_identity_collision');
    // OpenAI chat bodies do not carry a stable message identity. For clients
    // without X-Request-Id, fingerprint replay is deliberately time bounded;
    // otherwise a rolling one-message context would repeat an old reply forever.
    if(['completed','continued','continued_expired'].includes(turn?.status)&&!explicit&&Date.now()-Date.parse(turn.responseAt||0)>=(endpoint.replayWindowSeconds??60)*1000)turn=null;
    if(turn?.response){if(turn.status!=='continued'){core('complete',turn);turn.status='completed';save(ctx,file,turn);}return sendCompletion(res,turn.response,input.stream);}
    if(turn?.status==='completed'){
      try{const message=core('replay',turn);return sendCompletion(res,{...(turn.responseMeta||{}),choices:[{index:0,message,finish_reason:'stop'}]},input.stream);}
      catch{return json(res,409,{error:{code:'delivered_reply_unavailable',message:'回复已完成，但正式原文已变化或不可用；不会自动再次调用模型。'}});}
    }
    if(turn?.status==='continued_expired')return json(res,409,{error:{code:'tool_reply_expired',message:'工具中间回复缓存已过期，请使用新的请求 ID。'}});
    if(turn?.status==='calling')return json(res,409,{error:{code:'upstream_result_uncertain',message:'上次请求结果尚未确认，请勿自动重试；确认供应商状态后使用新的请求 ID。'}});
    const selected=require('../../../developer-modules/gateway-chat-models/backend/private-resolve').resolveForGateway(ctx.memoryId);
    if(!selected)throw new Error('gateway_model_not_selected');
    ctx.runCore(['adapter',ctx.id,'cleanup','--memory',ctx.memoryId,'--apply'],{reserve:true});
    turn={session:sid,requestId:crypto.randomUUID(),fingerprint,status:'prepared',userTimestamp:new Date().toISOString()};
    const block=core('prepare',{...turn,userFingerprint:fingerprint,modelId:selected.modelId,modelName:selected.model,host:'adapter-proxy'});
    try{turn.status='calling';save(ctx,file,turn);}catch(error){core('fail',turn);throw error;}
    if(input.stream){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});res.write(': preparing\n\n');heartbeat=setInterval(()=>{if(!res.destroyed)res.write(': waiting\n\n');},15000);}
    const response=await fetch(selected.baseUrl.replace(/\/$/u,'')+'/chat/completions',{
      method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+selected.apiKey},
      body:JSON.stringify({...Object.fromEntries(['tools','tool_choice','parallel_tool_calls','max_tokens','max_completion_tokens','temperature','top_p','response_format'].filter(key=>input[key]!==undefined).map(key=>[key,input[key]])),model:selected.model,messages:[...block.messages,...input.messages],stream:false}),signal:AbortSignal.timeout(180000),redirect:'error'
    });
    if(!response.ok){core('fail',turn);turn.status='failed';save(ctx,file,turn);throw new Error('upstream_http_'+response.status);}
    const result=await response.json();
    const choice=result.choices?.[0];
    let message;
    try{message=protocol.answer(choice);}catch(error){core('fail',turn);turn.status='failed';save(ctx,file,turn);throw error;}
    turn.responseAt=new Date().toISOString();turn.response={id:result.id,object:'chat.completion',created:result.created,model:'sm-claude',choices:[{index:0,message,finish_reason:choice.finish_reason}],usage:result.usage};
    if(message.tool_calls){core('release',turn);turn.memoryReleased=true;turn.status='continued';save(ctx,file,turn);return sendCompletion(res,turn.response,input.stream);}
    turn.rows=protocol.cleanRows(input.messages,userIndex,message,turn.userTimestamp,turn.responseAt);
    turn.status='import_pending';save(ctx,file,turn);
    core('complete',turn);turn.status='completed';save(ctx,file,turn);
    sendCompletion(res,turn.response,input.stream);
  }catch(error){
    // Never send upstream bodies, private paths, or provider credentials.
    const code=/^[a-z][a-z0-9_]+$/u.test(error.message)?error.message:'gateway_operation_failed';
    if(!res.headersSent)json(res,400,{error:{code,message:'请求未完成；请在网关管理页检查发送和录入状态。'}});
    else res.end('data: '+JSON.stringify({error:{code}})+'\n\n');
  }finally{if(heartbeat)clearInterval(heartbeat);if(lock)inflight.delete(lock);}
}
module.exports={handle,resolve,session};
