'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const {execFileSync}=require('node:child_process');
const home=fs.mkdtempSync(path.join(os.tmpdir(),'sm16-sandbox-'));
process.env.HOME=process.env.USERPROFILE=home;
process.env.STMEM_DB_PATH=path.join(home,'.stone_memory','stone-memory.db');
for (const key of Object.keys(process.env)) if(key.startsWith('STMEM_REBUILD_')) delete process.env[key];
const {getMemoryContext,CONFIG_PATH}=require('../src/config');
assert.equal(CONFIG_PATH,path.join(home,'.stone_memory','stmem.json'));
const {applyBindingAdd}=require('../src/services/memory-binding-config');
const {handleStrategy}=require('../src/web/routes/strategy');
const {readQueue}=require('../src/services/rebuild-queue');
const {appendRebuildLog,updateContextUsage}=require('../src/services/rebuild-log');
const run=(...args)=>execFileSync(process.execPath,[path.resolve(__dirname,'../bin/stmem'),...args],{encoding:'utf8'});
const memory=()=>JSON.parse(run('memory','create')).memory.memoryId;
const server=http.createServer((req,res)=>handleStrategy(req,res,new URL(req.url,'http://localhost')));
test.before(()=>new Promise(resolve=>server.listen(0,'127.0.0.1',resolve)));
test.after(()=>{server.close();if(fs.realpathSync(home)===home && path.basename(home).startsWith('sm16-sandbox-'))fs.rmSync(home,{recursive:true,force:true})});
async function api(id,input=null,expected=200){
 const get=typeof input==='string'||!input;
 const url=`http://127.0.0.1:${server.address().port}/api/libraries/${id}/strategy${get&&input?'?bindingId='+encodeURIComponent(input):''}`;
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
   {type:'response_item',payload:{type:'message',role:'assistant',content:[{type:'output_text',text:name}]}}
  ]:[{type:'user',uuid:'test-uuid',sessionId:name,parentUuid:null,message:{role:'user',content:'sample'}}];
  fs.writeFileSync(file,lines.map((row,i)=>JSON.stringify({...row,timestamp:`2026-11-12T01:00:0${i}Z`})).join('\n')+'\n');
 }
 const {binding}=applyBindingAdd(id,{provider,sessionRoot,externalThreadId:name});return {file,bindingId:binding.id};
}
const policy={windowDays:3,toolPairs:0,summaryLimit:12,minImportance:2,watermark:false};
const preview=(bindingId,p=policy)=>({action:'preview',bindingId,policy:p});
const confirm=({bindingId,policy,fingerprint})=>({action:'execute',bindingId,policy,fingerprint,confirmed:true});
const save=(response,bindingId,policy)=>({action:'save',revision:response.revision,bindingId,policy});

test('SM16：空库、双库版本隔离、默认/单窗覆盖与恢复、真实 CLI 继承，用量和注入严格区分窗口',async()=>{
 const id=memory(),other=memory();const empty=await api(id);assert.deepEqual(empty.bindings,[]);
 assert.equal(empty.bindingId,null);await api(other,save(empty,null,policy),409);
 const a=add(id,'first'),b=add(id,'second');
 updateContextUsage(id,{bindingId:b.bindingId,usedTokens:85,detectedMaxTokens:100});
 appendRebuildLog(id,{bindingId:b.bindingId,status:'completed',threadFile:b.file,injectedFeelings:3});
 const initial=await api(id,a.bindingId);assert.equal(initial.usage,null);assert.equal(initial.lastCompleted,null);
 const measured=await api(id,b.bindingId);assert.equal(measured.usage.percent,85);assert.equal(measured.lastCompleted.injectedFeelings,3);
 await api(id,save(empty,null,policy),409);
 await api(id,save(initial,null,{...policy,toolPairs:-1}),422);
 await api(id,{...save(initial,null,policy),sessionRoot:'private'},422);
 const body=save(initial,null,policy),file=path.join(home,'input.json');fs.writeFileSync(file,JSON.stringify(body),{mode:0o600});
 assert.equal(JSON.parse(run('strategy','--memory',id,'--batch-file',file,'--validate')).applied,false);
 assert.deepEqual((await api(id)).defaults,initial.defaults);
 const after=await api(id,body);assert.deepEqual(after.defaults,policy);assert.ok(after.bindings.every(b=>b.override===null));
 const custom={...policy,windowDays:7,watermark:true};
 const override=await api(id,save(after,b.bindingId,custom));assert.deepEqual(override.bindings.map(b=>b.effective),[policy,custom]);
 assert.match(run('rebuild','--memory',id,'--binding',b.bindingId),/window=7, pairs=0, watermark/);
 const reset=await api(id,save(override,b.bindingId,null));assert.deepEqual(reset.bindings.map(b=>b.effective),[policy,policy]);
 assert.equal(reset.primaryBindingId,a.bindingId);assert.equal(reset.lastCompleted.injectedFeelings,3);
});
test('SM16：Codex 副窗口只读试算，旧确认/错目标拒绝，执行后检查并提示重启，无重复应用',async()=>{
 const id=memory(),a=add(id,'main'),b=add(id,'alt');const main=fs.readFileSync(a.file,'utf8'),source=fs.readFileSync(b.file,'utf8');
 const original=await api(id);const plan=await api(id,preview(b.bindingId));
 assert.equal(plan.mode,'apply');assert.equal(plan.stats.windowDays,3);assert.ok(plan.stats.estimatedOutputBytes>0);assert.equal(plan.stats.injectedRules,2);
 assert.equal(fs.readFileSync(b.file,'utf8'),source);assert.deepEqual(await api(id),original);
 const request=confirm(plan);
 await api(id,{...request,confirmed:false},409);await api(id,{...request,bindingId:a.bindingId},409);
 await api(id,{...request,policy:{...policy,windowDays:4}},409);
 fs.appendFileSync(b.file,'\n');await api(id,request,409);
 const beforeSave=await api(id,preview(b.bindingId));await api(id,save(original,null,policy));await api(id,confirm(beforeSave),409);
 const fresh=confirm(await api(id,preview(b.bindingId)));const result=await api(id,fresh);
 assert.equal(result.status,'restart_required');assert.match(result.message,/重启/);await api(id,fresh,409);
 assert.equal(fs.readFileSync(a.file,'utf8'),main);assert.notEqual(fs.readFileSync(b.file,'utf8'),source);
 const view=await api(id,b.bindingId);assert.equal(view.primaryBindingId,a.bindingId);assert.equal(view.lastCompleted.windowDays,3);
});
test('SM16：Claude 仅排队，未执行不记完成，DSH 受管不访问会话文件',async()=>{
 const id=memory(),a=add(id,'claude','claude'),b=add(id,'managed','dsh');
 const old=fs.readFileSync(a.file,'utf8');const host=await api(id,b.bindingId);
 assert.equal(host.bindings[1].mode,'host');assert.match(host.suggestion,/宿主/);
 await api(id,preview(b.bindingId),409);await api(id,confirm({...preview(b.bindingId),fingerprint:'fake'}),409);
 assert.equal(fs.readFileSync(b.file,'utf8'),'fixture');
 const plan=await api(id,preview(a.bindingId));const receipt=await api(id,confirm(plan));
 assert.equal(receipt.status,'queued');const queued=readQueue().find(r=>r.requestId===receipt.requestId);
 assert.equal(queued.bindingId,a.bindingId);assert.equal(queued.summary.limit,12);assert.equal(queued.context.toolPairs,0);
 assert.equal((await api(id,a.bindingId)).lastCompleted,null);assert.equal(fs.readFileSync(a.file,'utf8'),old);
 await api(id,confirm(plan),409);
});

test('SM16：写后检查失败不报生效、不重放，策略试算不补建规则目录',async t=>{
 const id=memory(),target=add(id,'verify-synthetic');
 const root=getMemoryContext(id).root;
 assert.ok(root.startsWith(home+path.sep));
 const rules=path.join(root,'rules');assert.equal(fs.realpathSync(rules),rules);
 fs.renameSync(rules,path.join(root,'fixture-rules'));
 const plan=await api(id,preview(target.bindingId));assert.equal(plan.stats.injectedRules,0);assert.ok(!fs.existsSync(rules));
 const processApi=require('node:child_process'),spawn=processApi.spawnSync;
 let writes=0;
 t.mock.method(processApi,'spawnSync',(cmd,args,options)=>{
  if(args.includes('--check'))return {status:0,stdout:JSON.stringify({healthy:false})};
  if(args.includes('--apply'))writes++;
  return spawn(cmd,args,options);
 });
 const {strategy}=require('../src/services/injection-plan');
 assert.equal(strategy(id,confirm(plan),true).status,'check_failed');
 assert.throws(()=>strategy(id,confirm(plan),true),/STRATEGY_STALE/);
 assert.equal(writes,1);
});
