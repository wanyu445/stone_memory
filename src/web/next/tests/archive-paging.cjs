const {test}=require('node:test');
const assert=require('node:assert/strict');
const source=require('node:fs').readFileSync(require.resolve('../workflows/archive.js'),'utf8');
const create=require('node:vm').runInNewContext(source+'\ncreateArchiveWorkflow',{AbortController});
const date='2026-03-01',other='2026-03-02';
const row=(id,day=date)=>({date:day,id,role:'user',time:'12:00:00',text:'关键词'+id,kind:'conversations'});
const page=(rows,current=1,total=rows.length)=>({page:current,pageSize:2,total,totalPages:Math.ceil(total/2),rows,focusMissing:false});
function session(port,id='A'){
  const calls=[],states=[];
  const flow=create({memory:{id},dates:[date,other],label:r=>r.role,publish:s=>states.push(s),
    readPage(memory,q,{signal}){calls.push({id:memory.id,...q});return port(q,signal);}});
  return {flow,calls,states,get s(){return states.at(-1);}};
}

test('全库只读命中页；同秒按编号直达上下文，翻页不再携带定位，返回恢复第 2 页',async()=>{
  const a=session(q=>q.search?page(q.page===1?[row(1,other),row(2,other)]:[row(6)],q.page,3):
    q.focusId?page([row(5),row(6)],3,6):page([row(3),row(4)],2,6));
  await a.flow.search(' 关键词 ','all');await a.flow.turn(2);
  assert.deepEqual(a.calls[1],{id:'A',kind:'conversations',page:2,search:'关键词'});
  const hit=a.s.hits[0];await a.flow.open(date,{hit});
  assert.deepEqual(a.calls[2],{id:'A',kind:'conversations',page:1,date,focusId:6});
  assert.equal(a.s.focus,1);assert.equal(a.s.dayPage,3);assert.equal(a.s.dayTotal,6);
  await a.flow.turn(2);assert.equal(a.s.focus,-1);assert.equal(a.calls[3].focusId,undefined);
  a.flow.back();assert.equal(a.s.resultPage,2);assert.equal(a.s.resultTotal,3);assert.equal(a.s.hits[0],hit);
  assert.equal(a.s.keyword,'关键词');assert.equal(a.s.scope,'all');assert.equal(a.calls.length,4);
});

test('证据限制用户原文；断连重试保留定位，删除或重复编号不误定位，可离线返回',async()=>{
  let result;
  const a=session(q=>{if(q.search)return page([row('b')]);if(!result)throw Error('断连');return result;});
  await a.flow.evidence(date,'关键词');
  assert.deepEqual(a.calls[0],{id:'A',kind:'conversations',page:1,date,search:'关键词',role:'user'});
  const hit=a.s.hits[0];await a.flow.open(date,{hit});assert.equal(a.s.phase,'error');
  result={...page([row('a')]),focusMissing:true};await a.flow.retry();
  assert.deepEqual(a.calls[2],a.calls[1]);assert.equal(a.s.phase,'missing');assert.equal(a.s.focus,-1);
  result=page([row('b'),row('b')]);await a.flow.retry();assert.equal(a.s.phase,'missing');
  a.flow.back();assert.equal(a.s.scope,'evidence');assert.equal(a.s.hits[0],hit);
});

test('空日、当天无命中、搜索拒绝后重试，时间不跨页猜测',async()=>{
  let result=page([]);const a=session(()=>{if(!result)throw Error('拒绝');return result;});
  await a.flow.open(date);assert.equal(a.s.phase,'ready');assert.equal(a.s.dayTotal,0);
  result=null;await a.flow.search('词','day');assert.equal(a.s.phase,'error');
  result=page([]);await a.flow.retry();assert.deepEqual(a.calls[2],a.calls[1]);assert.equal(a.calls[2].date,date);
  assert.equal(a.s.phase,'results');assert.equal(a.s.resultTotal,0);
  result=page([row(1),{...row(2),time:'12:00:01'}],1,3);
  await a.flow.open(date,{time:'12:00:00'});assert.equal(a.s.phase,'missing');
});

test('换词和切库取消，端口忽略取消也不能回填',async()=>{
  const pending=[];const a=session((q,signal)=>new Promise(resolve=>pending.push({signal,resolve})));
  const first=a.flow.open(date),second=a.flow.search('词','all');a.flow.close();
  const count=a.states.length,b=session(()=>page([row('B')]),'B');await b.flow.open(date);
  for(const {signal,resolve} of pending){assert.ok(signal.aborted);resolve(page([row('A')]));}
  await Promise.all([first,second]);assert.equal(a.states.length,count);assert.equal(b.calls[0].id,'B');assert.equal(b.s.dayRows[0].id,'B');
});
