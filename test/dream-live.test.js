'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const home=fs.mkdtempSync(path.join(os.tmpdir(),'sm-dream-live-'));
process.env.HOME=process.env.USERPROFILE=home;
delete process.env.STMEM_DB_PATH;
const {CONFIG_PATH,getMemoryContext}=require('../src/config');
assert.equal(CONFIG_PATH,path.join(home,'.stone_memory','stmem.json'));
const {MemoryStore}=require('../src/storage/memory-store');
const {DreamStore}=require('../src/storage/dream-store');
const {startWebServer}=require('../src/web/server');
const cli=(...args)=>JSON.parse(execFileSync(process.execPath,[path.resolve(__dirname,'../bin/stmem'),...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const day='2026-01-03',other='2026-01-04';
let a,b,base,server;
test.before(async()=>{
  a=cli('memory','create').memory.memoryId;b=cli('memory','create').memory.memoryId;
  const root=getMemoryContext(a).root;
  // 仅造两个空素材日：真实生成 CLI 只可能在素材校验处失败，不存在可提交给模型的经历。
  const store=new MemoryStore({memoryDir:path.join(root,'memory'),threadId:a});
  try{for(const d of [day,other])store.setDayState(d,{status:'completed'});assert.equal(store.listFeelings().length,0)}finally{store.close()}
  server=await startWebServer({host:'127.0.0.1',port:0});base=`http://127.0.0.1:${server.address().port}`;
});
test.after(async()=>{
  if(server)await new Promise(resolve=>server.close(resolve));
  assert.equal(fs.realpathSync(home),home);assert.equal(path.dirname(home),os.tmpdir());assert.ok(path.basename(home).startsWith('sm-dream-live-'));
  fs.rmSync(home,{recursive:true,force:true});
});
async function request(id,suffix='',body,status=200,method='PUT'){
  const res=await fetch(`${base}/api/libraries/${id}/dreams${suffix}`,body?{method,headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
  const result=await res.json();assert.equal(res.status,status,JSON.stringify(result));return result;
}
test('隔离 HTTP → CLI 策略批量校验、预览不消费、切换内容范围、秘典独立',async()=>{
  const initial=await request(a,'/preferences');assert.ok(initial.revision);
  const draft={revision:initial.revision,nsfwEnabled:true,oneShot:'nightmare',excludedTypes:['nightmare'],multipliers:{...initial.multipliers,beautiful:2}};
  const file=path.join(home,'fixture.json');fs.writeFileSync(file,JSON.stringify(draft),{mode:0o600});
  assert.equal(cli('dream','policy','--memory',a,'--batch-file',file,'--validate').applied,false);
  const preview=await request(a,'/policy-preview',draft,200,'POST');assert.equal(preview.conflict,'PIN_OVERRIDES_GUARD');
  assert.equal((await request(a,'/preferences')).revision,initial.revision);
  const result=await request(a,'/policy',draft);assert.deepEqual(result.distribution.final,preview.final);
  await request(a,'/policy',draft,409);
  assert.equal((await request(b,'/preferences')).oneShot,null);
  const updated=await request(a,'/preferences');assert.equal(updated.oneShot.dreamType,'nightmare');
  const safe={...draft,revision:updated.revision,nsfwEnabled:false};
  await request(a,'/policy',{...safe,excludedTypes:['nightmare','beautiful']},422);
  await request(a,'/policy',{...safe,oneShot:'erotic'},422);
  assert.equal((await request(a,'/preferences')).revision,updated.revision);
  const saved=await request(a,'/policy',safe);assert.equal(saved.distribution.final.beautiful,1);
  assert.equal((await request(a,'/preferences')).oneShot.token,updated.oneShot.token);
  const original=await request(a,'/prompt?type=beautiful');
  assert.equal((await request(a,'/prompt',{type:'beautiful',content:'合成模板'})).custom,true);
  assert.equal((await request(b,'/prompt?type=beautiful')).content,original.content);
  assert.equal((await request(a,'/prompt?type=beautiful',{},200,'DELETE')).content,original.content);
});
test('双库任务隔离、重入只受理一次、失败脱敏和同日档案查重（零模型）',async()=>{
  const args={date:day,requestId:'fixture-001'};
  await request(b,'/generate',args,422,'POST');
  const started=await request(a,'/generate',args,202,'POST');assert.equal(started.job.status,'running');
  const duplicate=await request(a,'/generate',args,202,'POST');assert.equal(duplicate.reused,true);assert.equal(duplicate.job.startedAt,started.job.startedAt);
  await request(a,'/generate',{...args,date:other},409,'POST');
  let result;
  for(let n=0;n<100;n++){
    result=await request(a);if(result.job.status==='failed')break;
    await new Promise(resolve=>setTimeout(resolve,30));
  }
  assert.equal(result.job.status,'failed');assert.ok(!JSON.stringify(result.job).includes(home));assert.equal((await request(b)).job,null);
  assert.equal((await request(a,'/generate',args,200,'POST')).job.status,'failed');
  new DreamStore().save({threadId:a,date:other,dreamType:'beautiful',title:'合成档案',body:'合成正文'});
  await request(a,'/generate',{date:other},409,'POST');
  assert.equal((await request(a,'?date='+other)).latest.body,'合成正文');
});
