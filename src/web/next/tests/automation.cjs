const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const workflow=require('node:vm').runInNewContext(fs.readFileSync(require.resolve('../workflows/automation.js'),'utf8')+';createAutomationWorkflow');
const worker=()=>({memoryId:'demo',label:'山间日记',enabled:true,running:true,status:'running',modules:{archive:true,miner:false,compression:false}});
test('自动化：单项更新串行处理，失败后只回读，不重放',async()=>{
 const calls=[],row=worker();let release;
 const flow=workflow('demo',{read:async id=>{calls.push(id);return row},write:async(id,body)=>{calls.push(JSON.stringify(body));await new Promise(r=>release=r);throw Error('offline')}});
 await flow.run();const submit=flow.run(null,{module:'archive',enabled:false});assert.equal(await flow.run(null,{module:'compression',enabled:true}),undefined);release();
 const result=await submit;assert.equal(result.data.modules.archive,true);assert.match(result.message,/未确认/);assert.deepEqual(calls,['demo','{"module":"archive","enabled":false}','demo']);
 for(const module of ['dream','watcher','profile'])await assert.rejects(flow.run(null,{module,enabled:true}));
});
test('自动化：快照、全局、跨库和不完整状态不能提交',async()=>{
 for(const row of [{...worker(),memoryId:'B'},{...worker(),modules:{}},null])await assert.rejects(workflow('demo',{read:async()=>row}).run());
 const global=workflow(null,{read:async()=>({supervisor:{running:false},workers:[worker()]})});await global.run();await assert.rejects(global.run(null,{module:'miner',enabled:true}));
 const local=workflow('demo',{snapshot:true,read:async()=>worker()});await local.run();await assert.rejects(local.run(null,{module:'miner',enabled:true}));
});
test('自动化：Supervisor 未能启动与设置未保存分别反馈',async()=>{
 const flow=workflow('demo',{read:async()=>({...worker(),running:false}),write:async()=>({memoryId:'demo',applied:true,startFailed:true})});await flow.run();const result=await flow.run(null,{module:'archive',enabled:true});assert.match(result.message,/未能启动/);assert.equal(result.data.running,false);
});
test('SM-05 手机交互：逐库三项即时保存，后台服务只有状态',{skip:!process.env.SM05_E2E},async t=>{
 const b=require('./chrome-helper.js')(fs.mkdtempSync('/tmp/sm05-'));t.after(()=>b.child.kill());await b.open('about:blank');await b.send('Page.enable');await b.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 await b.send('Page.addScriptToEvaluateOnNewDocument',{source:`const row=${JSON.stringify(worker())};window.posts=[];window.fetch=async (url,options={})=>{
   if(url==='api/automation')return Response.json({supervisor:{running:true},workers:[row,{...row,memoryId:'other',label:'拾光',enabled:false,running:false,status:'disabled'}]});
   if(url==='api/libraries/demo/automation'){
     if(options.method==='POST'){const input=JSON.parse(options.body);posts.push(input);row.modules[input.module]=input.enabled;return Response.json({applied:true,memoryId:'demo'})}
     return Response.json(row);
   }
   return Response.json({libraries:[{memoryId:'demo',libraryName:row.label,configured:true}]});
 }`});
 await b.send('Page.navigate',{url:'http://127.0.0.1:8772/#/m/demo/workshop/automatic'});
 async function wait(expr){for(let i=0;i<90;i++){if(await b.eval(expr))return;await new Promise(r=>setTimeout(r,60))}throw Error(expr+' '+await b.eval('document.body.innerText'))}
 async function shot(name){await b.eval('document.fonts.ready.then(()=>true)');assert.equal(await b.eval('document.documentElement.scrollWidth<=innerWidth'),true);if(process.env.SM05_SHOTS)fs.writeFileSync('/tmp/sm05-'+name+'.png',Buffer.from((await b.send('Page.captureScreenshot')).data,'base64'))}
 await wait('document.querySelectorAll("[data-module]").length===3');assert.doesNotMatch(await b.eval('document.body.innerText'),/总监听|织梦|挖掘|本机设置/);
 await b.eval('document.querySelector("[data-module=miner]").click()');await wait('document.querySelector("[data-module=miner]")?.checked');await shot('automatic');
 assert.equal(await b.eval('JSON.stringify(posts)'),JSON.stringify([{module:'miner',enabled:true}]));
 await b.eval(`MemoryShell.navigate('me','')`);await wait(`!!document.querySelector('[data-shell-action="me/services"]')`);await shot('me');
 await b.eval(`document.querySelector('[data-shell-action="me/services"]').click()`);await wait(`document.body.innerText.includes('Supervisor')`);
 assert.equal(await b.eval('document.querySelectorAll("[data-automation] input").length'),0);await shot('services');
 await b.send('Emulation.setDeviceMetricsOverride',{width:320,height:720,mobile:true,deviceScaleFactor:1});await shot('small');
 await b.eval(`row.running=false;document.querySelector('[data-refresh]').click()`);await wait('document.body.innerText.includes("等待启动")');assert.equal(await b.eval('posts.length'),1);
});
