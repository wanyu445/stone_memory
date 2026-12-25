const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const create=require('node:vm').runInNewContext(fs.readFileSync(require.resolve('../workflows/windows.js'),'utf8')+';createWindowWorkflow');
const data={memoryId:'demo',primaryBindingId:'main',bindings:[{id:'main',enabled:true},{id:'other',enabled:true,canImport:true,rebuildMode:'direct',batches:[{id:'batch',status:'applied'}]},{id:'readonly',readOnly:true}]};
test('窗口管理：主项不可删、只读不可写、批次不能跨窗口',async()=>{
 const flow=create('demo',{request:async()=>data});await flow.list();
 for(const args of [['main','remove'],['main','revert','batch'],['other','revert','bad'],['readonly','primary']])await assert.rejects(flow.preview(...args));
});
test('窗口管理：切换目标作废迟到计划，确认只执行一次',async()=>{
 const calls=[];const flow=create('demo',{request:async(id,phase,body)=>{calls.push(phase);return phase?{memoryId:id,...body,token:'safe',applied:true}:data}});
 await flow.list();const pending=flow.preview('other','primary');flow.cancel();await assert.rejects(pending);await assert.rejects(flow.apply());
 await flow.preview('other','revert','batch');const write=flow.apply();await assert.rejects(flow.apply());assert.equal((await write).batchId,'batch');assert.deepEqual(calls,['','plan','plan','apply']);
});
test('窗口管理：无论断线或目标错配均不重放',async()=>{
 const flow=create('demo',{request:async(id,phase,body)=>phase?{memoryId:id,...body,token:'test',applied:true,...(phase==='apply'?{bindingId:'wrong'}:{})}:data});
 await flow.list();await flow.preview('other','disable');await assert.rejects(flow.apply(),/未确认/);await assert.rejects(flow.apply());
});
for(const mode of ['direct','queue','host'])test('主窗口和非主窗口重建均不触发换主：'+mode,async()=>{
 const rows={...data,bindings:data.bindings.slice(0,2).map(b=>({...b,rebuildMode:mode}))};
 const calls=[];const flow=create('demo',{request:async(id,phase,body)=>{
   if(!phase)return rows;calls.push([phase,body.action,body.bindingId]);
   return {memoryId:id,...body,token:'preview',applied:true,rebuildMode:mode,queued:mode==='queue'};
 }});
 for(const item of rows.bindings){
   await flow.list();assert.ok(flow.actions(item).includes('rebuild'));await assert.rejects(flow.preview(item.id,'switch'));
   await flow.preview(item.id,'rebuild');
   if(mode==='host'){await assert.rejects(flow.apply());assert.equal(calls.length,0)}
   else{await flow.apply();assert.deepEqual(calls.splice(0),[['plan','rebuild',item.id],['apply','rebuild',item.id]])}
 }
});
