const test=require('node:test'),assert=require('node:assert/strict');
const create=require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../workflows/libraries.js'),'utf8')+';createLibraryWorkflow');
const a={id:'a',label:'同名',layout:'memory-v1',configured:false},b={...a,id:'b',configured:true};
const plan={memoryId:b.id,label:b.label,token:'revision-b',allowed:true,recoverable:true,impact:{files:2,moduleDataFiles:0,messages:3,features:0,feelings:1,notes:0,bindings:1}};
test('创建成功后读失败、连续提交和重试只写一次',async()=>{
 let writes=0,reads=0;
 const flow=create({save:async()=>{writes++;return {id:a.id}},invalidate(){},list:async()=>{if(!reads++)throw Error();return [a,b]}});
 const run=()=>flow.submit('create',{label:a.label});
 const first=run();await assert.rejects(run(),/处理中|处理/);assert.equal((await first).retry,true);
 assert.equal((await run()).rows.length,2);await run();assert.equal(writes,1);
});
test('续配固定原 ID，不使用同名库，状态变化时拒绝',async()=>{
 let rows=[b,a],writes=0;
 const port={list:async()=>rows,save:async input=>{assert.equal(input.memoryId,a.id);writes++;rows=[b,{...a,configured:true}];return {id:a.id}},invalidate:id=>assert.equal(id,a.id)};
 const run=()=>create(port,a).submit('configure',{label:a.label,user:'甲',ai:'乙',scenario:'study'});
 assert.equal((await run()).rows[1].configured,true);await assert.rejects(run(),/变化/);assert.equal(writes,1);
});
test('预览取消、错名、跨库和禁止删除都不写；确认只删目标',async()=>{
 let writes=0;
 const port={preview:async()=>plan,remove:async(id,input)=>{assert.equal(id,b.id);assert.equal(input.token,plan.token);writes++;return {id}},invalidate:id=>assert.equal(id,b.id),list:async()=>[a]};
 const flow=create(port,b);await flow.preview();await assert.rejects(flow.submit('remove',{confirmation:'x'}),/名称/);
 await assert.rejects(create(port,a).preview(),/不一致/);
 const denied=create({...port,preview:async()=>({...plan,allowed:false,reason:'请先停止任务'})},b);
 assert.match((await denied.preview()).reason,/停止/);await assert.rejects(denied.submit('remove',{confirmation:b.label}),/预览/);
 assert.equal(writes,0);const result=await flow.submit('remove',{confirmation:b.label});assert.equal(result.removed,b.id);assert.equal(result.rows[0].id,a.id);assert.equal(writes,1);
});
test('断线后仅查询，不能按同名库认定创建成功',async()=>{
 let writes=0;const flow=create({save:async()=>{writes++;throw Error('离线')},list:async()=>[b]});
 for(let i=0;i<2;i++)assert.match((await flow.submit('create',{label:b.label})).message,/未确认/);
 assert.equal(writes,1);
});
