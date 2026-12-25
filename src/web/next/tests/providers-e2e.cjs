const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
test('SM-03 真实服务商 HTTP/CLI 与手机表单；上游用合成回答',{skip:!process.env.SM01_BACKEND},async t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'sm03-'));process.env.HOME=home;delete process.env.STMEM_DB_PATH;
 const root=path.resolve(process.env.SM01_BACKEND);
 assert.equal(require(root+'/src/config').CONFIG_PATH,path.join(home,'.stone_memory/stmem.json'));
 const server=await require(root+'/src/web/server').startWebServer({port:0});
 t.after(()=>server.close());const base='http://127.0.0.1:'+server.address().port;
 const b=require('./chrome-helper.js')(home);t.after(()=>b.child.kill());
 const handler=server.listeners('request')[0];server.off('request',handler);
 const probes=[];
 server.on('request',async(req,res)=>{
   if(/^\/api\/profiles\/(test|models)$/.test(req.url)){
     let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);probes.push(body);
     res.end(JSON.stringify(req.url.endsWith('test')?{ok:true,model:body.model}:{models:['sample-fast','sample-pro']}));return;
   }
   if(req.method!=='GET'||!/^\/(?:$|assets\/|v\/|fallback\.css|build\.json)/.test(req.url))return handler(req,res);
   const file=await fetch('http://127.0.0.1:8772'+req.url);
   res.writeHead(file.status,{'Content-Type':file.headers.get('Content-Type')||'application/octet-stream'});res.end(Buffer.from(await file.arrayBuffer()));
 });
 const data=await (await fetch(base+'/api/libraries',{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify({libraryName:'山间日记',ai:'山风',user:'小禾',scenario:'study'})})).json();
 const id=data.library.memoryId;
 await b.open(base+'/#/m/'+id+'/me/api');
 const wait=async expr=>{for(let i=0;i<120;i++){if(await b.eval(expr))return;await new Promise(r=>setTimeout(r,60))}throw Error(expr+' '+await b.eval('document.body.innerText'))};
 const click=async s=>{await wait(`document.querySelector('${s}')?.disabled===false`);await b.eval(`document.querySelector('${s}').click()`)};
 const shot=async name=>{await b.eval('document.fonts.ready.then(()=>true)');assert.equal(await b.eval('document.documentElement.scrollWidth<=innerWidth'),true);if(process.env.SM03_SHOTS)fs.writeFileSync('/tmp/sm03-'+name+'.png',Buffer.from((await b.send('Page.captureScreenshot')).data,'base64'))};
 await click('[data-pv=new]');await b.eval(`for(const [k,v] of Object.entries({id:'sample',provider:'示例服务商',key:'test-credential-private',baseUrl:'https://example.com/v1'}))document.querySelector('.pv-page form').elements[k].value=v`);
 await click('[data-pv=models]');await wait('!!document.querySelector("[data-models] select")');
 await b.eval(`{const select=document.querySelector('[data-models] select');select.value='sample-fast';select.dispatchEvent(new Event('change'))}`);
 await click('[data-pv=test]');await wait('document.body.innerText.includes("连接成功")');await shot('after');
 assert.equal(probes[1].model,'sample-fast');assert.equal(probes[1].key,'test-credential-private');
 await click('.pv-save');await wait('!!document.querySelector("[data-pv=edit]")');
 const list=async()=>{const raw=await (await fetch(base+'/api/profiles')).text();assert.ok(!raw.includes('test-credential-private'));return JSON.parse(raw).profiles};
 assert.equal((await list())[0].hasKey,true);
 await click('[data-pv=edit]');assert.equal(await b.eval('document.querySelector("[name=key]").value'),'');
 await click('[data-pv=test]');await wait('document.body.innerText.includes("连接成功")');assert.ok(!Object.hasOwn(probes[2],'key'));
 await b.send('Emulation.setDeviceMetricsOverride',{width:320,height:740,mobile:true,deviceScaleFactor:1});await shot('edit');
 await b.eval(`MemoryShell.navigate('workshop','mining')`);
 await wait('!!document.querySelector("[data-miner-picker] select option[value=\\"0\\"]")');
 await b.eval(`document.querySelector('[data-miner-picker] select').value='0'`);
 await click('[data-manage]');await wait('!!document.querySelector("[data-pv=new]")');await click('[data-pv=back]');
 await wait('document.querySelector("[data-miner-picker] select")?.value==="0"');
 await click('[data-apply]');await wait('document.body.innerText.includes("已应用到")');await shot('assigned');
 assert.equal((await list())[0].uses[0].memoryId,id);assert.equal(await b.eval('JSON.stringify(localStorage).includes("test-credential-private")'),false);
});
