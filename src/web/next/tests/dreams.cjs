const test=require('node:test');
const assert=require('node:assert/strict');
const workflow=require('../workflows/dreams.js');
const mock=require('../mock/dreams.js');
const day='2026-01-03';
function fixture(){
  let now=0,tick;
  const values=new Map(),store={keys:id=>({dream:`legacy:${id}`,simulatedDreams:`mock:${id}`}),getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
  const adapter=id=>mock({memory:{id},store,now:()=>now});
  const open=(memoryId='A',port=adapter(memoryId))=>workflow({memoryId,port,schedule:fn=>tick=fn,cancel:id=>{if(id===tick)tick=null}});
  return {open,adapter,values,advance(ms){now+=ms;tick?.()}};
}
test('关闭自动仍可手动；受理、排队、重开、终态及双库隔离',()=>{
  const f=fixture(),a=f.open();let state;
  a.setAutomatic(false);
  const leave=a.subscribe(v=>state=v);
  assert.equal(a.start('2026-02-30').phase,'idle');
  assert.equal(a.start(day).phase,'accepted');
  assert.equal(a.start('2026-01-04').day,day);
  assert.equal(state.rows.length,0);
  f.advance(900);assert.equal(state.phase,'queued');leave();
  f.advance(800);assert.equal(state.phase,'queued');
  const next=f.open();assert.equal(next.query().phase,'running');
  f.advance(1500);const result=next.query();assert.equal(result.phase,'completed');
  assert.equal(result.rows[0].date,day);assert.match(result.rows[0].title,/示例/);
  assert.equal(next.start(day).phase,'rejected');assert.equal(next.query().rows.length,1);
  assert.deepEqual(f.open('B').query().rows,[]);
  assert.throws(()=>f.adapter('A').archive('B'));
});
test('共享开关不被旧设置覆盖，旧草稿只读，偏好冲突可识别',()=>{
  const f=fixture(),old=JSON.stringify({automaticDream:true,oneShot:'beautiful'});
  f.values.set('legacy:A',old);
  const a=f.open(),version=a.preferences().version;assert.equal(a.automatic(),true);
  f.open().setAutomatic(false);a.savePreferences(version,{oneShot:'nightmare'});
  assert.equal(a.automatic(),false);assert.throws(()=>a.savePreferences(version,{}));
  a.setAutomatic(true);assert.equal(f.open().automatic(),true);assert.equal(f.open('B').automatic(),false);
  assert.equal(f.values.get('legacy:A'),old);
});
test('提交断连先查档案，未知、写后读失败都不重放',()=>{
  const f=fixture(),p=f.adapter('A'),calls=[];let broken=false;
  const a=f.open('A',{
    submit(id,date){calls.push('submit');p.submit(id,date);throw Error('断连')},
    archive(id){calls.push('archive');return broken?[]:p.archive(id)},
    latest(id){calls.push('latest');return p.latest(id)}
  });
  a.query();calls.length=0;assert.equal(a.start(day).phase,'unknown');a.start(day);
  f.advance(4000);broken=true;assert.equal(a.query().phase,'refreshFailed');a.start(day);
  assert.deepEqual(calls,['submit','archive','latest','archive']);
  broken=false;assert.equal(a.query().phase,'completed');
});
test('损坏档案不是空日，失败终态与读取失败分开',()=>{
  const f=fixture();f.values.set('mock:A','{');const a=f.open();
  assert.equal(a.query().phase,'readFailed');assert.equal(a.start(day).canStart,false);
  const failed=f.open('B',{archive:()=>[],latest:()=>({day,phase:'failed'})});
  assert.equal(failed.query().phase,'failed');
});
