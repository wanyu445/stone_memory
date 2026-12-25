const test=require('node:test'),assert=require('node:assert/strict');
const create=require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../workflows/profile.js'),'utf8')+';createProfileWorkflow');
const target={id:'a',label:'旧名'};
const form={label:'新名',aiName:'乙',userName:'甲',userGender:'female',scenario:'accompany'};
const config={memoryId:'a',libraryName:'新名',ai:'乙',user:'甲',userGender:'female',scenario:'accompany'};
const row={id:'a',label:'新名',aiName:'乙',userName:'甲'};
test('资料保存核对响应与清单，同值重复提交不再次写入',async()=>{
 let writes=0,invalidations=0,listed=0,state=null;
 const inputs=[];
 const flow=create({read:async()=>({...config,...state}),save:async input=>{writes++;inputs.push(input);state=config;return {success:true,config:{...config}}},list:async()=>{listed++;return [{...row,label:state.libraryName,aiName:state.ai,userName:state.user}]},invalidate(){invalidations++}},target);
 const result=await flow.submit(form);
 assert.deepEqual({...result.fields},form);assert.equal(result.saved,true);assert.equal(result.verified,true);assert.equal(writes,1);assert.equal(listed,1);assert.equal(invalidations,1);
 assert.deepEqual({...inputs[0]},{libraryName:'新名',ai:'乙',user:'甲',userGender:'female',scenario:'accompany'});
 const again=await flow.submit(form);assert.equal(again.saved,true);assert.equal(writes,1);assert.equal(listed,2);
});
test('被拒绝时直接报错，不写也不刷新清单',async()=>{
 let listed=0;
 const flow=create({read:async()=>config,save:async()=>{throw Object.assign(Error('名称重复'),{unsubmitted:true})},list:async()=>{listed++;return [row]}},target);
 await assert.rejects(flow.submit(form),/名称重复/);assert.equal(listed,0);
});
test('保存结果未知只回读，回读失败后不再重复写入',async()=>{
 let writes=0;
 const flow=create({read:async()=>{throw Error('离线')},save:async()=>{writes++;throw Error('断线')},list:async()=>[row]},target);
 const first=await flow.submit(form);assert.equal(first.unknown,true);assert.equal(writes,1);
 const second=await flow.submit(form);assert.equal(second.unknown,true);assert.equal(writes,1);
});
test('断线但配置已落盘时以回读为准',async()=>{
 let writes=0,listed=0;
 const flow=create({read:async()=>({...config}),save:async()=>{writes++;throw Error('响应丢失')},list:async()=>{listed++;return [row]}},target);
 const result=await flow.submit(form);assert.equal(result.saved,true);assert.equal(result.verified,true);assert.equal(writes,1);assert.equal(listed,1);
});
test('回读显示未变化时保留用户输入且不谎报成功',async()=>{
 const old={...config,libraryName:'旧名',ai:'甲',user:'乙',userGender:'unspecified',scenario:'study'};
 const flow=create({read:async()=>old,save:async()=>{throw Error('响应丢失')},list:async()=>[row]},target);
 const result=await flow.submit(form);assert.equal(result.saved,false);assert.equal(result.fields.label,'旧名');
});
test('写后清单刷新失败只重试清单，不重写资料',async()=>{
 let writes=0,listed=0;
 const flow=create({read:async()=>config,save:async()=>{writes++;return {success:true,config}},list:async()=>{if(!listed++)throw Error('断线');return [row]}},target);
 const first=await flow.submit(form);assert.equal(first.saved,true);assert.equal(first.retry,true);assert.equal(writes,1);
 const second=await flow.submit(form);assert.equal(second.saved,true);assert.equal(second.retry,undefined);assert.equal(writes,1);assert.equal(listed,2);
});
test('输入校验与目标不符时不写',async()=>{
 let writes=0;
 const port={read:async()=>({...config,memoryId:'b'}),save:async()=>{writes++;return {success:true,config}},list:async()=>[row]};
 const flow=create(port,target);
 await assert.rejects(flow.submit({...form,label:'  '}),/名称/);
 await assert.rejects(flow.submit({...form,userGender:'其他'}),/性别/);
 await assert.rejects(flow.submit({...form,scenario:''}),/场景/);
 await assert.rejects(flow.read(),/不一致/);
 const other=create({...port,read:async()=>config},target);
 await other.submit(form);assert.equal(writes,1);
});
test('无目标不保存',async()=>{
 const flow=create({save:async()=>{throw Error('不应写入')}},null);
 await assert.rejects(flow.submit(form),/未指定/);
});
