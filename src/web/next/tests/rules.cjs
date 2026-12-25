const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const make=vm.runInNewContext(read('workflows/rules.js')+'\ncreateRuleWorkflow');
const origin='https://example.org';
const http=vm.runInNewContext(read('rule-api.js')+'\ncreateRuleHTTP',{URL,location:{origin},document:{baseURI:origin+'/proxy/'}});
const row={id:'a.md',text:'旧',enabled:true};
const snapshot={version:'"1"',rows:[row]};
const intent={action:'update',name:'a.md',content:'新',revision:1};
test('架构边界：应用流程与已迁移视图',()=>{
  for(const file of fs.readdirSync(path.resolve(__dirname,'../workflows')).filter(f=>f.endsWith('.js'))){
    assert.doesNotMatch(read('workflows/'+file),/\b(window|document|location|fetch|XMLHttpRequest|localStorage|sessionStorage|MemoryStore|MemoryAPI|alert|confirm|prompt)\b|\/api\//);
  }
  for(const file of ['strata/remote-rules.js','strata/rules.js','strata/summary-view.js','strata/retain-view.js','strata/experiences.js','prompt-view.js','gateway-view.js'])assert.doesNotMatch(read(file),/\b(fetch|XMLHttpRequest|localStorage|sessionStorage|setInterval|setTimeout|MemoryStore|MemoryAPI)\b|\/api\//);
  assert.doesNotMatch(read('strata/remote-rules.js'),/RuleService|createRuleHTTP|\.write\(/);
});
test('同名、无效对象、删除取消、过期意图均不写',async()=>{
  let writes=0;const f=make('A',{list:async()=>snapshot,write:()=>writes++});await f.refresh();
  for(const change of [{action:'import'},{action:'delete'},{name:'../a.md'},{revision:0},{content:'  '}])await f.submit({...intent,...change});
  assert.equal(writes,0);
});
test('写中互斥，回读真实结果，按库失效',async()=>{
  let finish,reads=0;const invalid=[];
  const f=make('A',{list:async()=>++reads===1?snapshot:{version:'"2"',rows:[{...row,text:'回读'}]},write:(id,x)=>{assert.equal(id,'A');assert.equal(x.version,'"1"');return new Promise(r=>finish=r)}},id=>invalid.push(id));
  await f.refresh();const save=f.submit(intent);assert.equal((await f.submit(intent)).phase,'busy');
  const b=make('B',{list:async()=>snapshot});await b.refresh();finish('saved');assert.equal((await save).rows[0].text,'回读');assert.deepEqual(invalid,['A']);
  assert.equal((await f.submit(intent)).phase,'blocked');
});
for(const phase of ['unknown','conflict','stale','rejected'])test(phase+'：失败恢复不重放写入',async()=>{
  let writes=0,reads=0;const f=make('A',{list:async()=>{if(++reads===2&&phase==='stale')throw Error();return snapshot},write:async()=>{writes++;if(phase==='unknown')throw Error();return phase==='stale'?'saved':phase}});
  await f.refresh();const r=await f.submit(intent);assert.equal(r.phase,phase);assert.equal(r.writable,phase==='rejected');
  if(phase!=='rejected')assert.equal((await f.submit(intent)).phase,'blocked');
  assert.equal((await f.refresh()).phase,'ready');assert.equal(writes,1);
});
test('旧 HTTP 无条件写能力只读，格式错误不装空，代理地址不丢',async()=>{
  let n=0;const f=make('A',http(id=>'lib/'+id+'/rules',async url=>{assert.equal(new URL(url,origin+'/proxy/').href,origin+'/proxy/lib/A/rules');return Response.json(++n===1?{rows:[]}:{})}));
  const first=await f.refresh();assert.equal(first.phase,'ready');assert.equal(first.writable,false);assert.equal((await f.submit({...intent,action:'import'})).phase,'blocked');assert.equal((await f.refresh()).phase,'readFailed');
  await assert.rejects(http(()=>'https://elsewhere.test/',()=>{}).list('A'));
});
test('正式库缺接口时不混入本机覆盖，预览也不能假成功',async()=>{
  const window={MemoryHTTPRoutes:{}};vm.runInNewContext(read('rule-service.js'),{window});
  const service=window.RuleService,m={id:'A'};
  assert.equal(service.remote(m),true);assert.equal(service.remote({...m,local:true}),false);
  assert.equal((await service.session(m).refresh()).writable,false);
  await assert.rejects(service.preview(m,[row]),/未接入/);
});
test('条件版本与动作映射，冲突不是成功',async()=>{
  const port=http(()=>'/rules',async(url,o)=>{
    if(!o.method)return Response.json({rows:[],version:'"3"'},{headers:{etag:'"3"','x-rule-preconditions':'collection-v1'}});
    assert.equal(o.headers['If-Match'],'"3"');assert.equal(o.method,'POST');assert.equal(o.headers['Content-Type'],'application/json');assert.deepEqual(JSON.parse(o.body),{name:'新.md',content:'新'});return new Response(null,{status:412});
  });const f=make('A',port);await f.refresh();assert.equal((await f.submit({...intent,action:'import',name:'新.md'})).phase,'conflict');
});
test('代理过滤 ETag 后仍从正文取版本并提交条件写',async()=>{
  let reads=0;
  const port=http(()=>'/rules',async(url,o)=>{
    if(!o.method)return Response.json({rows:[],version:++reads===1?'"4"':'"5"'});
    assert.equal(o.headers['If-Match'],'"4"');assert.equal(o.method,'POST');return Response.json({success:true,etag:'"5"'});
  });
  const f=make('A',port);const first=await f.refresh();assert.equal(first.writable,true);
  const saved=await f.submit({...intent,action:'import',name:'新.md',content:'新'});assert.equal(saved.phase,'ready');assert.equal(saved.revision,2);
});
