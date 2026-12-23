'use strict';
const fs=require('node:fs');
const crypto=require('node:crypto');
const POLICY={toolReplySeconds:600,terminalDays:30,maxTurns:1000};
const TERMINAL=new Set(['completed','failed','continued_expired']);
const FILE=/^turn-([a-f0-9]{64})\.json$/u;
function read(ctx,name){const file=ctx.resolveDataPath(name);if(!fs.existsSync(file))return null;if(!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink())throw new Error('unsafe_outbox_path');return JSON.parse(fs.readFileSync(file,'utf8'));}
function write(ctx,name,value){
  const temp=ctx.resolveDataPath('outbox-'+crypto.randomUUID()+'.tmp');
  try{fs.writeFileSync(temp,JSON.stringify(value),{mode:0o600,flag:'wx'});fs.renameSync(temp,ctx.resolveDataPath(name));}
  finally{fs.rmSync(temp,{force:true});}
}
function lock(ctx,fn){
  fs.mkdirSync(ctx.dataDir,{recursive:true,mode:0o700});
  const file=ctx.resolveDataPath('outbox.lock');let fd;
  try{fd=fs.openSync(file,'wx',0o600);}catch{throw new Error('outbox_busy');}
  try{return fn();}finally{fs.closeSync(fd);fs.rmSync(file,{force:true});}
}
function numericUsage(value,depth=0){
  if(!value||typeof value!=='object'||depth>2)return undefined;
  const entries=Object.entries(value).filter(([key])=>/^[a-z_]{1,64}$/u.test(key)).flatMap(([key,item])=>{
    if(Number.isFinite(item)&&item>=0)return [[key,item]];
    const nested=numericUsage(item,depth+1);return nested&&Object.keys(nested).length?[[key,nested]]:[];
  });return Object.fromEntries(entries);
}
function responseMeta(response){
  if(!response)return undefined;
  return {id:String(response.id||'').slice(0,128),object:'chat.completion',created:Number(response.created)||0,model:'sm-claude',...(response.usage?{usage:numericUsage(response.usage)}:{})};
}
function sanitize(turn,now=Date.now(),mtime=now){
  const age=Date.parse(turn.responseAt||turn.updatedAt||turn.userTimestamp)||mtime;
  const status=turn.status==='continued'&&now-age>=POLICY.toolReplySeconds*1000?'continued_expired':turn.status;
  const result=Object.fromEntries(['session','requestId','fingerprint','userTimestamp','responseAt','memoryReleased'].filter(key=>turn[key]!==undefined).map(key=>[key,turn[key]]));
  result.status=status;result.updatedAt=turn.updatedAt||new Date(mtime).toISOString();
  const meta=responseMeta(turn.responseMeta||turn.response);if(meta)result.responseMeta=meta;
  if(status==='continued'||status==='import_pending'){
    if(turn.response)result.response=turn.response;
    if(status==='import_pending'&&turn.rows)result.rows=turn.rows;
  }
  return result;
}
function entry(key,turn){return {key,turn:Object.fromEntries(['session','requestId','status','responseAt','updatedAt'].filter(k=>turn[k]!==undefined).map(k=>[k,turn[k]]))};}
function evict(ctx,index,reserve,now){
  let removed=0;
  const expired=index.turns.filter(row=>TERMINAL.has(row.turn.status)&&now-(Date.parse(row.turn.responseAt||row.turn.updatedAt)||now)>=POLICY.terminalDays*86400000);
  const remove=row=>{fs.unlinkSync(ctx.resolveDataPath('turn-'+row.key+'.json'));index.turns=index.turns.filter(item=>item.key!==row.key);removed++;};
  for(const row of expired)remove(row);
  const terminal=index.turns.filter(row=>TERMINAL.has(row.turn.status)).sort((a,b)=>String(a.turn.updatedAt).localeCompare(String(b.turn.updatedAt)));
  const limit=POLICY.maxTurns-(reserve?1:0);
  while(index.turns.length>limit&&terminal.length)remove(terminal.shift());
  return removed;
}
function cleanupLocked(ctx,{reserve=false,now=Date.now(),onRelease}={}){
  const index={version:1,turns:[]};let scrubbed=0;
  for(const name of fs.readdirSync(ctx.dataDir)){
    const match=FILE.exec(name);if(!match)continue;
    const file=ctx.resolveDataPath(name),original=read(ctx,name),turn=sanitize(original,now,fs.statSync(file).mtimeMs);
    if(['continued','continued_expired'].includes(turn.status)&&!turn.memoryReleased&&onRelease){onRelease(turn);turn.memoryReleased=true;}
    if(JSON.stringify(turn)!==JSON.stringify(original)){write(ctx,name,turn);scrubbed++;}
    index.turns.push(entry(match[1],turn));
  }
  const removed=evict(ctx,index,reserve,now);write(ctx,'outbox-index.json',index);
  if(reserve&&index.turns.length>=POLICY.maxTurns)throw new Error('outbox_capacity_reached');
  return {scrubbed,removed,remaining:index.turns.length,protected:index.turns.filter(row=>!TERMINAL.has(row.turn.status)).length};
}
function cleanup(ctx,options){return lock(ctx,()=>cleanupLocked(ctx,options));}
function save(ctx,key,turn){
  return lock(ctx,()=>{
    if(!/^[a-f0-9]{64}$/u.test(key)||!['prepared','calling','continued','continued_expired','failed','import_pending','completed'].includes(turn?.status))throw new Error('invalid_outbox_turn');
    if(!read(ctx,'outbox-index.json'))cleanupLocked(ctx);
    const index=read(ctx,'outbox-index.json');
    const old=index.turns.find(row=>row.key===key);
    if(!old){evict(ctx,index,true,Date.now());if(index.turns.length>=POLICY.maxTurns)throw new Error('outbox_capacity_reached');}
    const value=sanitize(turn);write(ctx,'turn-'+key+'.json',value);
    index.turns=index.turns.filter(row=>row.key!==key);index.turns.push(entry(key,value));write(ctx,'outbox-index.json',index);
    return {saved:true};
  });
}
function summary(ctx){
  const index=read(ctx,'outbox-index.json');
  return {policy:POLICY,needsCleanup:!index&&fs.existsSync(ctx.dataDir)&&fs.readdirSync(ctx.dataDir).some(name=>FILE.test(name)),turns:index?.turns||[]};
}
module.exports={cleanup,save,summary,sanitize,responseMeta,read,POLICY};
