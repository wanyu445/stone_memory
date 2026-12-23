'use strict';
const fs=require('node:fs');
const crypto=require('node:crypto');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
function read(ctx){
  const file=ctx.resolveDataPath('connections.json');
  if(!fs.existsSync(file))return {revision:0,endpoints:[]};
  return JSON.parse(fs.readFileSync(file,'utf8'));
}
function write(ctx,state){
  fs.mkdirSync(ctx.dataDir,{recursive:true,mode:0o700});
  const file=ctx.resolveDataPath('connections.json');
  const temp=ctx.resolveDataPath('connections-'+crypto.randomUUID()+'.tmp');
  try{fs.writeFileSync(temp,JSON.stringify(state),{mode:0o600,flag:'wx'});fs.renameSync(temp,file);}
  finally{fs.rmSync(temp,{force:true});}
}
function publicState(state){return {...state,endpoints:state.endpoints.map(({tokenHash,...row})=>row)};}
function mutate(ctx,payload,fn){
  fs.mkdirSync(ctx.dataDir,{recursive:true,mode:0o700});
  const lock=ctx.resolveDataPath('management.lock');
  let fd;try{fd=fs.openSync(lock,'wx',0o600);}catch{throw new Error('另一个设置操作正在进行，请稍后重试');}
  try{
    const state=read(ctx);
    if(payload.expectedRevision!==state.revision)throw new Error('设置已变化，请刷新后再操作');
    const result=fn(state);
    state.revision++;write(ctx,state);
    return {...publicState(state),...result};
  }finally{fs.closeSync(fd);fs.rmSync(lock,{force:true});}
}
function key(){return 'smg_'+crypto.randomBytes(32).toString('base64url');}
function authenticates(endpoint,token){
  return typeof token==='string'&&crypto.timingSafeEqual(Buffer.from(hash(token)),Buffer.from(endpoint.tokenHash));
}
module.exports={read,write,publicState,mutate,key,hash,authenticates};
