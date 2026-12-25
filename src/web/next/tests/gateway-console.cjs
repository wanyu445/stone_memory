const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const create=vm.runInNewContext(read('workflows/gateway-console.js')+'\ngatewayConsole');
const sample=(pendingTotal=1)=>({connection:{revision:'r1',endpoints:[{id:'e',enabled:true}]},delivery:{},pendingTotal});
test('连接写入绑定当前库与版本；取消不写；密钥离页清除',async()=>{
 const calls=[],life=new AbortController(),flow=create('A',async (...args)=>{calls.push(args);return args[1]==='rotate'?{token:'fake-secret'}:sample()},life.signal);
 await flow.act('status');await flow.act('rotate',{endpointId:'e'});assert.equal(calls.length,1);
 await flow.act('rotate',{endpointId:'e',confirmed:true});assert.equal(calls[1][0],'A');assert.equal(calls[1][2].expectedRevision,'r1');assert.equal(flow.state().secret,'fake-secret');life.abort();assert.equal(flow.state().secret,null);
});
test('补录只调用 retry，回读失败或未知结果都不自动重放',async()=>{
 const calls=[],life=new AbortController();const flow=create('B',async (id,op)=>{calls.push([id,op]);if(op==='status'&&calls.length>1)throw Error('disconnect');return sample()},life.signal);
 await flow.act('status');assert.match(await flow.act('retry',{confirmed:true}),/刷新失败/);await flow.act('retry',{confirmed:true});assert.deepEqual(calls,[['B','status'],['B','retry'],['B','status']]);
 const unknown=create('C',async (_,op)=>{if(op==='toggle')throw Error('disconnect');return sample()},life.signal);
 await unknown.act('status');assert.match(await unknown.act('toggle',{confirmed:true,endpointId:'e'}),/结果未知/);assert.equal(unknown.state().locked,true);
});
test('注入入口保持站内路由，网关页复用注入面板',()=>{
 assert.match(read('delivery-view.js'),/data-shell-action="workshop\/gateway"/);
 assert.doesNotMatch(read('delivery-view.js'),/target="_blank"|developer-adapters\//);
 assert.match(read('strategy-view.js'),/showManager:false/);
});

test('320px 网关：回流确认、创建、取消旋转和刷新核对',{skip:process.env.GATEWAY_UI!=='1'},()=>{
 const os=require('node:os'),{execFileSync}=require('node:child_process');
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'sm-gateway-ui-'));
 const page=path.join(profile,'fixture.html');
 const html=`<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;width:320px}${read('app-shell.css')}</style><main class="inj-page"></main><output></output><script>
 ${read('workflows/gateway-console.js')}
 ${read('gateway-view.js')}
 const esc=x=>String(x??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
 const q=s=>document.querySelector(s),flush=()=>new Promise(r=>setTimeout(r,15));
 let pending=1,writes=[];
 const data={connection:{revision:'r1',endpoints:[{id:'one',label:'合成 <入口>',enabled:true,mode:'proxy'}]},delivery:{},coreOrigin:'http://127.0.0.1:4187'};
 mountGatewayConsole(q('main'),{id:'A'},async(id,op,input)=>{if(id!=='A')throw Error('跨库');if(op==='status')return {...data,pendingTotal:pending};writes.push(op);if(op==='retry')pending=0;if(op==='create')return {token:'fixture-token'};},new AbortController().signal);
 const check=(ok,label)=>{if(!ok)throw Error(label)};
 (async()=>{await flush(); check(q('article').textContent.includes('合成 <入口>'),'转义');
 q('[data-gw=rotate]').click();q('[data-gw-confirm] button:last-child').click();check(!writes.length,'取消');
 const input=q('[name=label]');input.value='合成';input.dispatchEvent(new Event('input',{bubbles:true}));q('form').requestSubmit();await flush();check(q('[data-gw-key]').value==='fixture-token','一次性新密钥');q('[data-gw=close-key]').click();check(!q('[data-gw-key]'),'关闭密钥');
 q('[data-gw=retry]').click();q('[data-retry-confirm] button').click();await flush();check(writes.join()==='create,retry'&&q('[data-gw=retry]').disabled,'补录后回读');
 check(q('main').scrollWidth<=320,'无横向溢出');q('output').textContent='PASS';})().catch(error=>q('output').textContent=error.message);
 </script>`;
 try{fs.writeFileSync(page,html);const output=execFileSync('google-chrome',['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking','--user-data-dir='+profile,'--virtual-time-budget=1500','--dump-dom','file://'+page],{encoding:'utf8',timeout:15000,stdio:['ignore','pipe','pipe']});assert.equal(output.match(/<output>([^<]*)<\/output>/)?.[1],'PASS');}
 finally{if(path.dirname(profile)===os.tmpdir()&&path.basename(profile).startsWith('sm-gateway-ui-')&&fs.realpathSync(profile)===profile)fs.rmSync(profile,{recursive:true,force:true});}
});
