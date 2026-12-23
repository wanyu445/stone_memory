'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const {execFileSync}=require('node:child_process');
const home=fs.mkdtempSync(path.join(os.tmpdir(),'sm16-trim-'));
process.env.HOME=process.env.USERPROFILE=home;
process.env.STMEM_DB_PATH=path.join(home,'.stone_memory','stone-memory.db');
for (const key of Object.keys(process.env)) if(key.startsWith('STMEM_REBUILD_')) delete process.env[key];
const {CONFIG_PATH}=require('../src/config');
assert.equal(CONFIG_PATH,path.join(home,'.stone_memory','stmem.json'));
const {applyBindingAdd}=require('../src/services/memory-binding-config');
const {handleTrim}=require('../src/web/routes/trim');
const {readQueue}=require('../src/services/rebuild-queue');

const run=(...args)=>execFileSync(process.execPath,[path.resolve(__dirname,'../bin/stmem'),...args],{encoding:'utf8'});
const memory=()=>JSON.parse(run('memory','create')).memory.memoryId;
const server=http.createServer((req,res)=>handleTrim(req,res,new URL(req.url,'http://localhost')));
test.before(()=>new Promise(resolve=>server.listen(0,'127.0.0.1',resolve)));
test.after(()=>{server.close();if(fs.realpathSync(home)===home && path.basename(home).startsWith('sm16-trim-'))fs.rmSync(home,{recursive:true,force:true})});
async function api(id,input=null,expected=200){
 const get=typeof input==='string'||!input;
 const url=`http://127.0.0.1:${server.address().port}/api/libraries/${id}/trim${get&&input?'?binding='+encodeURIComponent(input):''}`;
 const response=await fetch(url,get?{}:{method:'POST',body:JSON.stringify(input),headers:{'Content-Type':'application/json'}});
 const body=await response.json();assert.ok(!JSON.stringify(body).includes(home));
 assert.equal(response.status,expected,JSON.stringify(body));return body;
}
function add(id,name,provider='codex'){
 const sessionRoot=path.join(home,provider,id);fs.mkdirSync(sessionRoot,{recursive:true});
 let file=path.join(sessionRoot,name+'.jsonl');
 if(provider==='dsh'){
  const dir=path.join(sessionRoot,'fixture',require('../src/lib/dsh-session-storage').encodeDshSessionSegment(name));
  fs.mkdirSync(dir,{recursive:true});file=path.join(dir,'session.v4.jsonl.zstd');fs.writeFileSync(file,'fixture');
 }else{
  const lines=provider==='codex'?[
   {type:'session_meta',payload:{id:name,base_instructions:'synthetic fixture'}},
   {type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text:'synthetic'}]}},
   {type:'response_item',payload:{type:'function_call',call_id:'tool-a',name:'test',arguments:'{}'}},
    {type:'response_item',payload:{type:'function_call_output',call_id:'tool-a',output:'result'}},
    {type:'response_item',payload:{type:'message',role:'assistant',content:[{type:'output_text',text:name}]}}
  ]:[{type:'user',uuid:'test-uuid',sessionId:name,parentUuid:null,message:{role:'user',content:'sample'}}];
  fs.writeFileSync(file,lines.map((row,i)=>JSON.stringify({...row,timestamp:`2026-11-12T01:00:0${i}Z`})).join('\n')+'\n');
 }
 const {binding}=applyBindingAdd(id,{provider,sessionRoot,externalThreadId:name});return {file,bindingId:binding.id};
}
function select(view){
 const {bindingId,windowDays,toolPairs,fingerprint}=view;
 return {action:'preview',bindingId,windowDays,toolPairs,fingerprint,excludedMessages:[view.items.rows[0].id],excludedTools:view.tools.rows.map(r=>r.id)};
}
async function confirm(id,selection){
 const {fingerprint,stats}=await api(id,selection);
 assert.ok(stats.estimatedOutputBytes>0);
 return {...selection,action:'apply',fingerprint,confirm:true};
}
test('SM16 Codex explicit secondary binding, protected selection, backup excludes permanently removed rows',async()=>{
 const id=memory(),first=add(id,'first'),target=add(id,'second');
 const read=b=>fs.readFileSync(b.file,'utf8');
 const main=read(first),source=read(target);
 await api(id,null,422);
 const view=await api(id,target.bindingId),request=select(view);
 assert.equal(view.tools.total,1);assert.equal(view.items.total,2);
 await api(id,{...request,excludedMessages:['not-in-preview']},422);
 await api(id,{...request,action:'apply',confirm:true},409);
 const stale=await confirm(id,request);
 await api(id,{...stale,confirm:false},409);
 await api(id,{...stale,excludedTools:[]},409);
 assert.equal(read(target),source);
 fs.appendFileSync(target.file,'\n');await api(id,stale,409);
 const fresh=await confirm(id,select(await api(id,target.bindingId)));
 const result=await api(id,fresh);
 assert.equal(result.status,'restart_required',JSON.stringify(result));assert.equal(result.backupVerified,true);
 assert.equal(result.trimmed.removedMessages,1);assert.equal(result.integrity.healthy,true);
 assert.equal(read(first),main);
 const dir=path.dirname(target.file),backup=fs.readdirSync(dir).find(name=>name.startsWith('second.jsonl.bak.'));
 for(const text of [read(target),fs.readFileSync(path.join(dir,backup),'utf8')])assert.doesNotMatch(text,/tool-a|"text":"second"/);
});
test('SM16 managed denied, Claude queue refuses changed target at consumption',async()=>{
 const id=memory(),a=add(id,'cc','claude'),b=add(id,'managed','dsh');
 await api(id,b.bindingId,409);
 const request=await confirm(id,select(await api(id,a.bindingId)));
 const result=await api(id,request);assert.equal(result.status,'queued');assert.equal(result.backupVerified,null);
 fs.appendFileSync(a.file,'\n'); const before=fs.readFileSync(a.file,'utf8');
 assert.throws(()=>run('rebuild','--run-pending','--memory',id),/TRIM_STALE/);
 assert.equal(fs.readFileSync(a.file,'utf8'),before);assert.ok(readQueue().some(r=>r.requestId===result.requestId));
});
