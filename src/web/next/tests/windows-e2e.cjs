const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('SM-04 手机端 → HTTP → CLI：接入查验、启停、换主、解绑',{skip:!process.env.SM04_BACKEND},async t=>{
 const home=fs.mkdtempSync('/tmp/sm04-');process.env.HOME=home;delete process.env.STMEM_DB_PATH;
 const root=path.resolve(process.env.SM04_BACKEND);
 assert.equal(require(root+'/src/config').CONFIG_PATH,path.join(home,'.stone_memory/stmem.json'));
 const {startWebServer,runStmem}=require(root+'/src/web/server');const server=await startWebServer({port:0});
 t.after(()=>server.close());const base='http://127.0.0.1:'+server.address().port;
 const b=require('./chrome-helper.js')(home);t.after(()=>b.child.kill());
 const handler=server.listeners('request')[0];server.off('request',handler);
 const requests=[];
 server.on('request',async(req,res)=>{
   if(req.url.includes('/windows'))requests.push(req.method+' '+req.url);
   if(req.method!=='GET'||!/^\/(?:$|assets\/|v\/|fallback\.css|build\.json)/.test(req.url))return handler(req,res);
   try{const file=await fetch('http://127.0.0.1:8772'+req.url);res.writeHead(file.status,{'Content-Type':file.headers.get('Content-Type')||'application/octet-stream'});res.end(Buffer.from(await file.arrayBuffer()))}catch{res.writeHead(503);res.end()}
 });
 const data=await (await fetch(base+'/api/libraries',{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify({libraryName:'山间日记',ai:'山风',user:'小禾',scenario:'study'})})).json();
 const id=data.library.memoryId;
 function add(externalThreadId){
   const file=home+'/'+externalThreadId+'.jsonl';
   fs.writeFileSync(file,JSON.stringify({type:'session_meta',payload:{id:externalThreadId}})+'\n'+JSON.stringify({type:'response_item',timestamp:'2026-01-02T03:04:05Z',payload:{type:'message',role:'user',content:[{type:'input_text',text:'合成测试记录'}]}})+'\n');
   const batch=home+'/binding.json';fs.writeFileSync(batch,JSON.stringify({provider:'codex',externalThreadId,sessionRoot:home}),{mode:0o600});
   return JSON.parse(runStmem(['binding','add','--memory',id,'--batch-file',batch,'--apply'])).binding.id;
 }
 const first=add('window-a');const url=base+'/api/libraries/'+id+'/windows';
 async function list(){const r=await fetch(url);const raw=await r.text();assert.equal(r.status,200,raw.slice(0,120));assert.ok(!raw.includes(home));return JSON.parse(raw)}
 assert.equal((await list()).primaryBindingId,first);
 const refused=await fetch(url+'/plan',{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify({action:'remove',bindingId:first})});
 assert.equal((await refused.json()).code,'WINDOW_PRIMARY');requests.length=0;
 await b.open(base+'/#/m/'+id+'/workshop/access');
 const wait=async expr=>{for(let i=0;i<100;i++){if(await b.eval(expr))return;await new Promise(r=>setTimeout(r,70))}throw Error(expr+' '+await b.eval('document.body.innerText'))};
 const click=async op=>{const selector=`document.querySelector('[data-window="${op}"]')`;await wait(selector+'?.disabled===false');await b.eval(selector+'.click()')};
 const shot=async name=>{await b.eval('document.fonts.ready.then(()=>true)');assert.equal(await b.eval('document.documentElement.scrollWidth<=innerWidth'),true);if(process.env.SM04_SHOTS)fs.writeFileSync('/tmp/sm04-'+name+'.png',Buffer.from((await b.send('Page.captureScreenshot')).data,'base64'))};
 await wait('!!document.querySelector("[data-window=copy]")');await click('copy');assert.equal(requests.filter(x=>x.startsWith('POST')).length,0);
 const second=add('window-b');await click('refresh');await click('pick:1');await shot('rebuild-other');
 for(const i of [1,0]){
   await click('pick:'+i);await click('rebuild');await wait('!!document.querySelector("[data-window=apply]")');
   const text=await b.eval('document.body.innerText');assert.match(text,/重建当前窗口/);assert.ok(text.includes(i?'window-b':'window-a'));assert.ok(!text.includes('设为主窗口'));
   await shot('rebuild-confirm-'+i);await click('cancel');
 }
 await shot('rebuild-main');assert.equal((await list()).primaryBindingId,first);await click('pick:1');
 await click('import');await click('apply');await click('revert:0');await click('apply');
 await wait('!!document.querySelector("[data-window=copy]")');
 assert.equal((await list()).bindings.find(x=>x.id===second).batches[0].status,'reverted');
 requests.length=0;
 await click('disable');await click('cancel');assert.equal(requests.filter(x=>x.endsWith('/apply')).length,0);
 await click('disable');await click('apply');await click('enable');await click('apply');await click('primary');await click('apply');
 await wait('!!document.querySelector("[data-window=copy]")');assert.equal((await list()).primaryBindingId,second);
 await b.send('Emulation.setDeviceMetricsOverride',{width:320,height:720,mobile:true,deviceScaleFactor:1});
 await click('pick:0');await click('remove');await wait('!!document.querySelector("[data-window=apply]")');await shot('confirm');await click('apply');await wait('!!document.querySelector("[data-window=copy]")');assert.equal((await list()).bindings.length,1);
});
