const test=require('node:test');
const assert=require('node:assert/strict');
const workflow=require('../workflows/live-dreams.js');
const adapter=require('../dream-http.js');
const day='2026-01-02',other='2026-01-01';
const base={threadId:'A',nsfwEnabled:false,oneShot:null,excludedTypes:[],multipliers:{beautiful:1,nightmare:1,erotic:1,beautiful_erotic:1,nightmare_erotic:1}};
function fixture(id='A'){
  const calls=[],archive={enabled:false,entries:[],eligibleDates:[other,day],coverage:{threadId:id},job:null};
  const prefs={...structuredClone(base),threadId:id},prompts={};
  const routes={async dream(target,path,options={}){
    assert.equal(target,id);const body=options.body&&JSON.parse(options.body);
    calls.push([path,options.method,body]);
    if(path==='dreams')return structuredClone(archive);
    if(path==='dreams/generate')return {success:true,job:archive.job={threadId:id,date:body.date,status:'running',startedAt:'t'}};
    if(path==='dreams/preferences')return structuredClone(prefs);
    if(path.startsWith('dreams/prompt')){
      const type=body?.type||path.split('=')[1];
      if(options.method==='DELETE')delete prompts[type];
      if(options.method==='PUT')prompts[type]=body.content;
      return {threadId:id,type,content:prompts[type]||'内置',custom:!!prompts[type]};
    }
    if(path==='dreams/pin')prefs.oneShot=body?{dreamType:body.dreamType,token:'new'}:null;
    else if(path==='dreams/nsfw')prefs.nsfwEnabled=body.enabled;
    else if(path==='dreams/guard'||path==='dreams/multiplier')Object.assign(prefs,body);
    else if(path==='dreams/policy-preview')return {valid:true};
    else throw Error(path);
    return prefs;
  }};
  const port=adapter(routes,id,owner=>assert.equal(owner,id));
  let tick;
  const run=workflow(port,{schedule:fn=>tick=fn,cancel:()=>{tick=null}});
  function complete(){archive.job.status='completed';archive.entries=[{date:day,title:'潮声',dreamType:'beautiful'}];archive.latest={...archive.entries[0],threadId:id,body:'合成正文'}}
  return {calls,archive,prefs,prompts,routes,port,run,complete,tick:()=>tick?.()};
}
test('关闭自动仍可手动，202 只受理；重开轮询、终态核对、双库隔离',async()=>{
  const a=fixture(),b=fixture('B');await a.run.query();
  assert.equal((await a.run.start('2026-02-31')).phase,'idle');
  const p=a.run.start(day);await a.run.start(day);assert.equal((await p).phase,'accepted');
  assert.equal(a.calls.filter(c=>c[1]==='POST').length,1);
  let state;const leave=a.run.subscribe(v=>state=v);await new Promise(setImmediate);
  assert.equal(state.phase,'running');leave();assert.equal(a.tick(),undefined);
  assert.equal((await b.run.query()).phase,'idle');a.complete();
  const final=await a.run.query();assert.equal(final.phase,'completed');assert.equal(final.rows[0].text,'合成正文');
  await a.run.start(day);assert.equal(a.calls.filter(c=>c[1]==='POST').length,1);
  a.archive.coverage.threadId='B';assert.equal((await a.run.query()).phase,'readFailed');
});
test('拒绝、断连、档案延迟、任务失败分别处理且不重放',async()=>{
  const a=fixture();await a.run.query();let count=0;
  a.port.submit=async()=>{count++;throw Object.assign(Error(),{status:422})};
  assert.equal((await a.run.start(day)).phase,'rejected');
  a.port.submit=async()=>{count++;throw Error()};
  assert.equal((await a.run.start(day)).phase,'unknown');await a.run.start(day);assert.equal(count,2);
  a.archive.job={threadId:'A',status:'completed',date:day};assert.equal((await a.run.query()).phase,'refreshFailed');
  a.complete();assert.equal((await a.run.query()).phase,'completed');
  a.archive.job={threadId:'A',status:'failed',date:other};assert.equal((await a.run.query()).phase,'failed');
});
test('仅写变化的梦境规则，预览不消耗牵引，恢复与内容关闭后不再读受限秘典',async()=>{
  const a=fixture(),before=await a.run.preferences(),draft=structuredClone(before);
  draft.nsfwEnabled=true;draft.multipliers.beautiful=2;draft.excludedTypes=['nightmare'];draft.oneShot='nightmare';draft.prompts.beautiful='新模板';
  await a.run.preview(draft);assert.equal(a.calls.at(-1)[0],'dreams/policy-preview');assert.equal(a.prefs.oneShot,null);
  assert.equal(await a.run.savePreferences(before,draft),'saved');
  assert.deepEqual(a.calls.filter(c=>c[1]==='PUT').map(c=>c[0]),['dreams/nsfw','dreams/multiplier','dreams/guard','dreams/pin','dreams/prompt']);
  const next=await a.run.preferences(),reset=structuredClone(next);delete reset.prompts.beautiful;reset.nsfwEnabled=false;reset.oneShot='';
  assert.equal(await a.run.savePreferences(next,reset),'saved');assert.equal(a.prompts.beautiful,undefined);assert.equal(a.prefs.oneShot,null);
  a.calls.length=0;await a.run.preferences();assert.ok(!a.calls.some(c=>c[0].includes('erotic')));
});
test('成功回执后刷新失败，重查不重写；旧页迟到档案不接管新页',async()=>{
  const a=fixture(),before=await a.run.preferences(),draft=structuredClone(before);
  draft.prompts.beautiful='已提交';
  const read=a.port.preferences;let calls=0;
  a.port.preferences=()=>{if(++calls===2)throw Error();return read()};
  assert.equal(await a.run.savePreferences(before,draft),'refreshFailed');
  assert.equal((await a.run.preferences()).prompts.beautiful,'已提交');
  assert.equal(a.calls.filter(c=>c[1]==='PUT').length,1);
  let release;const archive=a.port.archive;
  a.port.archive=()=>new Promise(resolve=>{release=resolve});
  const leave=a.run.subscribe(()=>{});leave();a.port.archive=archive;
  const seen=[];const close=a.run.subscribe(s=>seen.push(s));
  release({rows:[{date:day,text:'旧页'}],eligible:[day]});await new Promise(setImmediate);close();
  assert.ok(seen.every(s=>!s.rows.length));assert.equal(seen.at(-1).phase,'idle');
});
test('偏好冲突不写、部分成功停止，保留输入，自动化缺口只读',async()=>{
  const a=fixture(),before=await a.run.preferences(),draft=structuredClone(before);draft.oneShot='beautiful';draft.prompts.beautiful='保留';
  a.prefs.oneShot={dreamType:'nightmare'};assert.equal(await a.run.savePreferences(before,draft),'conflict');assert.ok(!a.calls.some(c=>c[1]));
  a.prefs.oneShot=null;const write=a.port.write;a.port.write=(k,v)=>{if(k==='beautiful')throw Error();return write(k,v)};
  assert.equal(await a.run.savePreferences(before,draft),'partial');assert.equal(draft.prompts.beautiful,'保留');assert.equal((await a.run.automatic()).disabled,true);
});
