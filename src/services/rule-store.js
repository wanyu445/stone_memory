const fs = require('node:fs');
const path = require('node:path');
const {createHash,randomUUID} = require('node:crypto');
const {getMemoryContext} = require('../config');
const {assertNoSymlinkInPath} = require('../security/local-data-permissions');
const {acquireProcessLock} = require('../lib/process-lock');

function ruleDir(memoryId) {
  const dir = path.join(getMemoryContext(memoryId).root,'rules');
  assertNoSymlinkInPath(dir);
  return dir;
}
function ruleFile(dir,name) {
  const file = path.join(dir,name);
  assertNoSymlinkInPath(file);
  return file;
}
function validName(name) {
  return typeof name === 'string' && /^[\w.()\-\u4e00-\u9fff]+\.md$/.test(name) && Buffer.byteLength(name)<=255;
}
function readState(dir) {
  const file = ruleFile(dir,'.injection-state.json');
  let state;
  try { state=JSON.parse(fs.readFileSync(file,'utf8')); }
  catch(error) { if(error.code==='ENOENT')return {}; throw error; }
  if(!state || Array.isArray(state) || typeof state!=='object' || Object.values(state).some(v=>typeof v!=='boolean'))throw Error('规则启停状态异常');
  return state;
}
function snapshot(memoryId,dir=ruleDir(memoryId)) {
  const state=readState(dir);
  const names=fs.existsSync(dir)?fs.readdirSync(dir).filter(name=>name.endsWith('.md')).sort():[];
  const rows=names.map(name=>({name,content:fs.readFileSync(ruleFile(dir,name),'utf8'),injected:state[name]!==false}));
  const etag='"'+createHash('sha256').update(JSON.stringify([memoryId,rows])).digest('hex')+'"';
  return {rows,etag,state};
}
function listRules(memoryId) { return snapshot(memoryId).rows; }
function publish(file,content,create=false) {
  const temp=path.join(path.dirname(file),`.rule-${randomUUID()}.tmp`);
  fs.writeFileSync(temp,content,{flag:'wx',mode:0o600});
  try {
    if(create)fs.linkSync(temp,file); // 不覆盖已有目录项，即便有外部写入者。
    else fs.renameSync(temp,file);
  } finally { fs.rmSync(temp,{force:true}); }
}
function changeRule(memoryId,{action,name,content,expected},apply) {
  const dir=ruleDir(memoryId);
  const deny=(status,error)=>({success:false,status,error});
  if(!validName(name)||!['import','update','enable','disable','delete'].includes(action))return deny(422,'规则名或操作无效');
  const writing=action==='import'||action==='update';
  if(writing&&(typeof content!=='string'||!content.trim()||content.includes('\0')))return deny(422,'规则正文无效');
  function run(){
    if(ruleDir(memoryId)!==dir)return deny(409,'目标记忆体发生变化');
    const {etag,rows,state}=snapshot(memoryId,dir);
    if(expected!==undefined&&expected!==etag)return deny(412,'规则已变化，请重新读取');
    const exists=rows.some(r=>r.name===name);
    if((action==='import')===exists)return deny(409,exists?'规则名称已存在':'规则已不存在');
    if(!apply)return {valid:true,applied:false,etag};
    const file=ruleFile(dir,name),statePath=ruleFile(dir,'.injection-state.json');
    if(writing){
      publish(file,content,action==='import');
    }else if(action==='delete'){
      const temp=path.join(dir,`.deleted-${randomUUID()}.tmp`);
      fs.renameSync(file,temp);
      try {
        if(Object.hasOwn(state,name)){delete state[name];publish(statePath,JSON.stringify(state,null,2));}
      }catch(err){fs.renameSync(temp,file);throw err;}
      fs.unlinkSync(temp);
    }else{
      state[name]=action==='enable';publish(statePath,JSON.stringify(state,null,2));
    }
    const after=snapshot(memoryId,dir);
    return {success:true,name,etag:after.etag,enabled:after.rows.filter(r=>r.injected).map(r=>r.name),injected:after.rows.find(r=>r.name===name)?.injected};
  }
  if(!apply)return run();
  const lock=ruleFile(dir,'.rules.lock');
  const lease=acquireProcessLock(lock,{marker:'stmem'});
  if(!lease.acquired)return deny(409,'另一窗口正在修改规则，请重新读取');
  try{return run()}finally{lease.release()}
}
function writeRule(id,name,content){
  const result=changeRule(id,{action:'import',name,content},true);
  if(!result.success)throw Error(result.error);
  return name;
}
module.exports={listRules,writeRule,snapshot,changeRule};
