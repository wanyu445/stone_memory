const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
// 只在独立测试进程使用新 HOME，浏览器的同源 API 只能指向临时正式服务。
test('SM-01 手机端 → HTTP → CLI：建库、续配、取消与最后一库删除',{skip:!process.env.SM01_BACKEND},async t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'sm01-'));
 process.env.HOME=home;delete process.env.STMEM_DB_PATH;
 const root=path.resolve(process.env.SM01_BACKEND);
 assert.equal(require(root+'/src/config').CONFIG_PATH,path.join(home,'.stone_memory/stmem.json'));
 const server=await require(root+'/src/web/server').startWebServer({port:0});
 t.after(()=>server.close());
 const base='http://127.0.0.1:'+server.address().port;
 const b=require('./chrome-helper.js')(home);t.after(()=>b.child.kill());
 const writes=[];
 server.prependListener('request',req=>{if(req.method!=='GET')writes.push(req.method+' '+req.url)});
 const list=async()=> (await (await fetch(base+'/api/libraries')).json()).libraries;
 assert.deepEqual(await list(),[]);
 // 仅替换测试实例的静态页面；所有 API 保留原认证和正式处理器。
 const handler=server.listeners('request').at(-1);
 server.off('request',handler);
 server.on('request',async(req,res)=>{
   if(req.method!=='GET'||!/^\/(?:$|assets\/|v\/|fallback\.css|build\.json)/.test(req.url))return handler(req,res);
   const file=await fetch('http://127.0.0.1:8772'+req.url);
   res.writeHead(file.status,{'Content-Type':file.headers.get('Content-Type')||'application/octet-stream'});
   res.end(Buffer.from(await file.arrayBuffer()));
 });
 await b.open(base+'/');
 const wait=async expr=>{for(let i=0;i<150;i++){
   if(await b.eval(expr))return;
   await new Promise(resolve=>setTimeout(resolve,60));
 }throw Error(expr+' '+await b.eval('document.body.innerText'))};
 await wait(`location.origin===${JSON.stringify(base)} && document.readyState==='complete'`);
 await b.send('Emulation.setDeviceMetricsOverride',{width:320,height:650,mobile:true,deviceScaleFactor:1});
 const click=async s=>{assert.equal(await b.eval('location.origin'),base);await wait(`!!document.querySelector('${s}')`);await b.eval(`document.querySelector('${s}').click()`)};
 const fill=async values=>b.eval(`for(const [k,v] of Object.entries(${JSON.stringify(values)}))document.querySelector('dialog[open] form').elements[k].value=v`);
 const shot=async name=>{
   await b.eval('document.fonts.ready.then(()=>true)');
   assert.equal(await b.eval(`document.documentElement.scrollWidth<=320 && [...document.querySelectorAll('dialog[open]')].every(d=>d.scrollWidth<=d.clientWidth)`),true);
   if(process.env.SM01_SHOTS)fs.writeFileSync(path.join(process.env.SM01_SHOTS,'sm01-'+name+'.png'),Buffer.from((await b.send('Page.captureScreenshot')).data,'base64'));
 };
 const save='dialog[open] .shell-save';
 await click('#prefs-global [data-create-memory]');await fill({label:'山间日记'});await click(save);
 await wait('!!document.querySelector("[data-configure-library]")');
 const [draft]=await list();assert.equal(draft.configured,false);
 await click('[data-configure-library]');await shot('configure');
 await fill({user:'小禾',ai:'山风',scenario:'study'});await click(save);
 await wait('!!document.querySelector("[data-select-memory]")');
 const [ready]=await list();assert.equal(ready.memoryId,draft.memoryId);assert.equal(ready.configured,true);
 assert.equal(ready.bound,false);assert.equal(ready.scenario,'study');
 await b.eval(`MemoryShell.navigate('workshop','more')`);
 const remove='[data-shell-action=remove-library]';await click(remove);await wait('!!document.querySelector("dialog[open]")');await shot('remove');
 await click('dialog[open] [data-close-dialog]');assert.equal(writes.length,2);
 await click(remove);await wait('!!document.querySelector("dialog[open] input[name=confirmation]")');
 await fill({confirmation:'错名'});await click(save);assert.equal(writes.length,2);
 await fill({confirmation:'山间日记'});await click(save);
 await wait('document.body.innerText.includes("还没有记忆体")');
 assert.deepEqual(await list(),[]);assert.deepEqual(writes,['POST /api/libraries','POST /api/libraries','DELETE /api/memories/'+ready.memoryId]);
 assert.equal(await b.eval('MemoryShell.current()'),null);await shot('empty');
});
