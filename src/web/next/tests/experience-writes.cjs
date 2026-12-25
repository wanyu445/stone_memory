const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const create=vm.runInNewContext(fs.readFileSync('workflows/experience-writes.js','utf8')+';createExperienceWrites');
const request={action:'hide',ids:['a','b'],confirmed:true};
test('经历跨页只固定版本，取消零写，部分失败只允许核对后重选',async()=>{
 let writes=0;const flow=create({id:'m'},{revise:async(m,items)=>{writes++;assert.equal(m.id,'m');assert.equal(items[0].revision,'old');return {memoryId:'m',saved:['a'],failed:['b']}}});
 flow.pin({id:'a',revision:'old'},true);flow.pin({id:'b',revision:'b1'},true);
 await flow.submit({...request,confirmed:false});assert.equal(writes,0);
 const r=await flow.submit(request);assert.equal(writes,1);assert.equal(r.failed[0],'b');assert.equal(r.locked,true);
 await flow.submit(request);assert.equal(writes,1);
});
test('跨库响应或断连均不能冒充已保存，双击不会重发',async()=>{
 for(const value of [null,{memoryId:'other',saved:['a'],failed:[]}]){
  let count=0;const flow=create({id:'m'},{async revise(){count++;if(!value)throw Error();return value}});
  const edit={ids:['a'],row:{id:'a',revision:'1'},action:'edit',text:'正文',confirmed:true};
  const [result]=await Promise.all([flow.submit(edit),flow.submit(edit)]);assert.match(result.message,/未知/);assert.equal(count,1);
 }
});
const picker=vm.runInNewContext(fs.readFileSync('workflows/retain.js','utf8')+';createMessagePicker',{AbortController});
test('同秒乱序选择按消息序号预览，不补中间项；旧 ID 缺失不静默替换',async()=>{
 const p=picker({id:'A'},{id:'e',retainIds:['x']},async()=>({page:1,total:0,missing:1,rows:[]}));
 await assert.rejects(p.begin(),/变化/);
 for(const seq of [3,1])p.toggle({id:String(seq),date:'2026-01-01',timestamp:'same',seq},true);
 assert.equal(p.preview(1).rows.map(r=>r.seq).join(','),'1,3');
});
test('锚点取消不写；保存后统计读失败不重复写入',async()=>{
 let n=0;const flow=create({id:'m'},{async pin(m,input){n++;assert.equal(input.messageIds.join(','),'x,z');return {memoryId:m.id,saved:['a'],failed:[]}},async readPage(){throw Error()}});
 const intent={ids:['a'],row:{id:'a',revision:'r',anchorRevision:'a'},action:'retain',on:true,refs:['x','z']};
 await flow.submit(intent);assert.equal(n,0);assert.match((await flow.submit({...intent,confirmed:true})).message,/已保存.*刷新失败/);assert.equal(n,1);
});
test('并发点不同摘要按顺序写入，成功后回读版本；重要度单独修改保留正文',async()=>{
  const calls=[],revisions=new Map([['a','r1'],['b','r1']]);
  const port={
    async revise(memory,items){calls.push(...items);for(const item of items){if(item.revision!==revisions.get(item.id))throw Error('stale');revisions.set(item.id,'r2')}return {memoryId:memory.id,saved:items.map(i=>i.id),failed:[]}},
    async readPage(memory,params){assert.equal(params.kind,'summaries');assert.ok(params.focusId);const id=params.focusId;return {rows:[{id,revision:revisions.get(id),text:id==='a'?'原文':'别的',importance:id==='a'?5:3,eventAnchor:true,retainAnchor:false}]}}
  };
  const flow=create({id:'m'},port);
  const a=port.revise;let active=0,peak=0;
  port.revise=async(...args)=>{active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,15));try{return await a(...args)}finally{active--}};
  const [hide,importance]=await Promise.all([
    flow.submit({action:'hide',ids:['a'],row:{id:'a',revision:'r1'},confirmed:true}),
    flow.submit({action:'importance',ids:['b'],importance:4,row:{id:'b',revision:'r1'},confirmed:true}),
  ]);
  assert.equal(peak,1);assert.equal(hide.saved[0],'a');assert.equal(importance.saved[0],'b');
  assert.equal(hide.row.importance,5);assert.equal(hide.row.revision,'r2');
  assert.equal(calls.find(i=>i.id==='b').importance,4);
  assert.ok(!('text' in calls.find(i=>i.id==='b')));
});
