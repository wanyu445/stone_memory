const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createProviderWorkflow,httpProviderPort}=vm.runInNewContext(['workflows/providers.js','provider-api.js'].map(f=>fs.readFileSync(require.resolve('../'+f),'utf8')).join('\n')+';({createProviderWorkflow,httpProviderPort})');
const a={id:'a',name:'甲',baseUrl:'https://example.com/v1',model:'alpha',models:[{id:'alpha',name:'alpha'}],hasKey:true,revision:'r1',uses:[{memoryId:'a'},{memoryId:'b'}]};
const port={credentials:true,validAddress:()=>true,uid:()=>1,list:async()=>[a]};
test('服务商：换 ID、换地址、删除共享资料都不会使用原密钥',async()=>{
 const flow=createProviderWorkflow(port,'a');await flow.list();
 await assert.rejects(flow.run('models',a,{...a,id:'b'}),/ID/);
 await assert.rejects(flow.run('test',a,{...a,baseUrl:'https://other.com'}),/地址/);
 await assert.rejects(flow.run('delete',a),/引用/);
 await assert.rejects(flow.run('set',a,{...a,key:'secret',clearKey:true}),/清除/);
});
test('服务商：拉取与问答不保存、不重复发起、拒绝无回答的成功',async()=>{
 const calls=[];const flow=createProviderWorkflow({...port,probe:async op=>{calls.push(op);return {models:['alpha','beta']}}});await flow.list();
 const first=flow.run('models',a,a);await assert.rejects(flow.run('test',a,a),/正在处理/);assert.equal((await first).length,2);
 await assert.rejects(flow.run('test',a,a),/有效/);assert.deepEqual(calls,['models','test']);
});
test('服务商：保存成功分配失败只重试分配，刷新后拒绝旧引用',async()=>{
 const calls=[];const flow=createProviderWorkflow({...port,list:async()=>[{...a}],write:async(op,input)=>{
   calls.push(op);if(op==='assign'){assert.equal(input.memoryId,'b');throw Object.assign(Error('conflict'),{rejected:true})}return {id:'a',applied:true}
 }},'b');const [old]=await flow.list();const {rows}=await flow.run('set',old,a);
 await assert.rejects(flow.run('assign',old),/更新/);
 for(let i=0;i<2;i++)await assert.rejects(flow.run('assign',rows[0]),/conflict/);
 assert.deepEqual(calls,['set','assign','assign']);
});
test('服务商：未知提交只能刷新，异常不回显上游内容',async()=>{
 const adapter=httpProviderPort(async()=>{throw Object.assign(Error('private-value'),{code:'PROBE_AUTH',status:422})});
 await assert.rejects(adapter.probe('test'),e=>!e.message.includes('private-value')&&e.message.includes('认证'));
 let n=0;const flow=createProviderWorkflow({...port,write:async()=>{n++;throw Error('offline')}});await flow.list();
 assert.equal((await flow.run('set',a,a)).reload,true);await assert.rejects(flow.run('set',a,a),/刷新/);assert.equal(n,1);
});
