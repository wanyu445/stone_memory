// node --test tests/archive.cjs；只用合成日期和注入的只读端口。
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const source=require('node:fs').readFileSync(require.resolve('../workflows/archive.js'),'utf8');
const create=vm.runInNewContext(source+'\ncreateArchiveWorkflow',{AbortController});
const dates=[1,2,3,4,5].map(n=>'2026-03-0'+n);
const day=dates[4];
const row=(text,id)=>({time:'10:10:10',text,id,role:'user'});
function session(getDay,id='a'){
  const calls=[],states=[];
  const flow=create({memory:{id},dates,label:r=>r.role,publish:s=>states.push(s),
    getDay(m,key,{signal}){calls.push([m.id,key]);return getDay(key,signal);}});
  return {flow,calls,states,get s(){return states.at(-1);}};
}

test('跨日每次最多两个日期；失败手动重试，按日期合并且不重复',async()=>{
  let offline=true;
  const a=session(key=>{if(key===day&&offline)throw Error('断连');return [row('a[b')];});
  await a.flow.search('A[','all');
  assert.deepEqual(a.calls,[['a',day],['a',dates[3]]]);
  assert.equal(a.s.failures,1);assert.equal(a.s.remaining,3);
  await a.flow.more();assert.equal(a.calls.length,4);
  await a.flow.more();assert.equal(a.calls.length,5);assert.equal(a.s.hits.length,4);
  offline=false;await a.flow.more();assert.equal(a.calls.length,6);
  assert.deepEqual(Array.from(a.s.hits,h=>h.date),dates.slice().reverse());
  assert.equal(a.s.done,5);assert.equal(a.s.failures,0);
});

test('同秒按原位置校验完整内容，修改摘录以外的正文后不误定位，返回原结果页',async()=>{
  const rows=Array.from({length:43},(_,i)=>row('词'+'甲'.repeat(140)+i));
  const a=session(()=>rows);
  await a.flow.open(day);await a.flow.search('词','day');a.flow.turn(2);
  const hit=a.s.hits[20];assert.equal(hit.index,22);assert.ok(hit.excerpt.length<100);
  await a.flow.open(day,{hit});assert.equal(a.s.focus,22);assert.equal(a.s.dayPage,2);
  a.flow.back();assert.equal(a.s.resultPage,2);assert.equal(a.s.keyword,'词');
  rows.splice(22,1);await a.flow.open(day,{hit});assert.equal(a.s.phase,'missing');assert.equal(a.s.focus,-1);
  a.flow.back();assert.equal(a.s.resultPage,2);assert.equal(a.s.scope,'day');assert.equal(a.calls.length,4);
});

test('稳定编号移动可定位，删除、重复或仅有同秒时间时不猜测',async()=>{
  const rows=[row('甲',1),row('乙',2)];const a=session(()=>rows);
  await a.flow.open(day,{time:rows[0].time});assert.equal(a.s.phase,'missing');
  await a.flow.search('user','day');const hit=a.s.hits[0];
  rows.reverse();await a.flow.open(day,{hit});assert.equal(a.s.focus,0);
  rows.push(row('丙',2));await a.flow.retry();assert.equal(a.s.phase,'missing');
  rows.pop();rows.shift();await a.flow.retry();assert.equal(a.s.phase,'missing');
  a.flow.back();assert.equal(a.s.hits.length,2);
});

test('空日、无命中、坏文件和读取拒绝分开呈现；上下文失败仍可返回',async()=>{
  let rows=[row('原文')];const a=session(()=>rows);
  await a.flow.open('2026-03-06');assert.equal(a.calls.length,0);assert.equal(a.s.dayRows.length,0);
  await a.flow.open(day);await a.flow.search('无','day');assert.equal(a.s.hits.length,0);assert.equal(a.s.failures,0);
  await a.flow.search('原','day');const hit=a.s.hits[0];rows=[null];
  await a.flow.open(day,{hit});assert.equal(a.s.phase,'error');
  rows=Promise.reject(Error('拒绝'));await a.flow.retry();assert.equal(a.s.phase,'error');
  a.flow.back();assert.equal(a.s.hits[0],hit);
});

test('暂停、换词和切库中止旧读，即使端口忽略取消也不能回填',async()=>{
  const pending=[];
  const a=session((key,signal)=>new Promise(resolve=>pending.push({signal,resolve})));
  const first=a.flow.search('旧','all');a.flow.pause();assert.equal(a.s.remaining,5);
  const next=a.flow.more(),replacement=a.flow.search('新','all');a.flow.close();
  const count=a.states.length,b=session(()=>[row('新库')],'b');await b.flow.open(day);
  for(const {signal,resolve} of pending){assert.ok(signal.aborted);resolve([row('新旧')]);}
  await Promise.all([first,next,replacement]);assert.equal(a.states.length,count);
  assert.deepEqual(b.calls,[['b',day]]);assert.equal(b.s.dayRows[0].text,'新库');
});
