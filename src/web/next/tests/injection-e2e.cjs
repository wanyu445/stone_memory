const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const root=process.env.SM16_BACKEND;
test('SM16：导出、网关、绑定目标与裁剪隔离',{skip:!root},async t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'sm16-browser-'));
 process.env.HOME=process.env.USERPROFILE=home;process.env.STMEM_DB_PATH=path.join(home,'.stone_memory','stone-memory.db');
 const server=await require(root+'/src/web/server').startWebServer({port:0}),base=`http://127.0.0.1:${server.address().port}`;
 const b=require('./chrome-helper.js')(path.join(home,'chrome'));
 t.after(async()=>{server.close();if(b.child.exitCode===null){const done=new Promise(r=>b.child.once('exit',r));b.child.kill();await done}assert.equal(fs.realpathSync(home),home);assert.ok(path.basename(home).startsWith('sm16-browser-'));fs.rmSync(home,{recursive:true,force:true})});
 const {library}=await (await fetch(base+'/api/libraries',{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify({libraryName:'山间日记',ai:'山风',user:'小禾',scenario:'study'})})).json();const id=library.memoryId;
 const dir=require(root+'/src/config').getMemoryContext(id).root;assert.ok(dir.startsWith(home+'/'));
 const store=new (require(root+'/src/storage/memory-store').MemoryStore)({memoryDir:path.join(dir,'memory'),threadId:id});
 const date='2026-12-15',batch=Array.from({length:45},(_,i)=>i+1);
 store.insertMessages([{timestamp:'2026-12-14T01:30:00Z',sourceDate:'2026-12-14',role:'user',text:'前一天的原文'}]);
 store.insertMessages(batch.map(i=>({timestamp:'2026-12-15T01:30:00Z',sourceDate:date,role:i%2?'user':'assistant',text:'山间散步 · '+i})));
 store.replaceDay(date,{feelings:batch.map(i=>({id:'s'+i,content:'林间小路 跑步锻炼身体 山间 '+i,importance:3})),features:batch.map(i=>({id:'f'+i,content:(i<=3?'喜欢晨光 跑步锻炼身体 ':'喜欢晨光 ')+'林间小路 山间 '+i,category:'work',importance:3}))});store.db.prepare("UPDATE features SET source_date='' WHERE id IN ('f1','f2','f3')").run();store.close();
 const name='window-016',sessionRoot=path.join(home,'fixture');fs.mkdirSync(sessionRoot);
 const file=path.join(sessionRoot,name+'.jsonl');
 const original=[{type:'session_meta',payload:{id:name,base_instructions:'synthetic fixture'}},
   {type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text:'山间问路'}]}},
   {type:'response_item',payload:{type:'function_call',call_id:'tool-a',name:'test',arguments:'{}'}},
   {type:'response_item',payload:{type:'function_call_output',call_id:'tool-a',output:'result'}},
   {type:'response_item',payload:{type:'message',role:'assistant',content:[{type:'output_text',text:'向东走'}]}}
 ].map((line,i)=>JSON.stringify({...line,timestamp:`2026-11-12T01:00:0${i}Z`})).join('\n')+'\n';
 fs.writeFileSync(file,original);
 const {binding}=require(root+'/src/services/memory-binding-config').applyBindingAdd(id,{provider:'codex',sessionRoot,externalThreadId:name});
 const handler=server.listeners('request')[0],calls=[];server.off('request',handler);server.on('request',async(req,res)=>{if(req.url.startsWith('/api/')){calls.push(req.url);return handler(req,res)}try{const r=await fetch('http://127.0.0.1:8772'+req.url);res.writeHead(r.status,{'Content-Type':r.headers.get('content-type')||'application/octet-stream'});res.end(Buffer.from(await r.arrayBuffer()))}catch{res.writeHead(503);res.end()}});
 await b.open('about:blank');await b.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});await b.send('Page.navigate',{url:base+'/#/m/'+id+'/workshop/injection'});
 const wait=async expr=>{for(let i=0;i<70;i++){if(await b.eval(expr).catch(()=>false))return;await new Promise(r=>setTimeout(r,60))}throw Error(expr+' '+await b.eval('document.body.innerText.slice(0,900)')+' '+calls.slice(-4))};
 async function shot(name){await b.eval('document.fonts.ready.then(()=>true)');assert.equal(await b.eval('document.documentElement.scrollWidth<=innerWidth'),true);if(process.env.SM16_SHOTS)fs.writeFileSync('/tmp/sm16-'+name+'.png',Buffer.from((await b.send('Page.captureScreenshot')).data,'base64'))}
 const has=s=>wait(`document.body.innerText.includes(${JSON.stringify(s)})`);
 const click=selector=>b.eval(`document.querySelector(${JSON.stringify(selector)}).click()`);
 await wait(`document.querySelector('[data-format=md]')?.disabled===false`);await shot('pack');assert.ok(calls.some(x=>x.endsWith('/gateway/pack')));
 await b.eval(`window.saved=[];URL.createObjectURL=blob=>{blob.text().then(t=>saved.push(t));return 'blob:test'};HTMLAnchorElement.prototype.click=()=>{}`);
 await click('[data-format=md]');await wait(`saved.length===1`);assert.ok(await b.eval(`saved[0]===document.querySelector('.inj-page pre').textContent&&!saved[0].includes('山间散步')`));
 await click('[data-kind=gateway]');await wait(`document.querySelector('[data-save]')?.disabled===false`);await shot('gateway');
 await b.eval(`(()=>{const n=document.querySelector('[name=summaryLimit]');n.value='8';n.dispatchEvent(new Event('input',{bubbles:true}))})()`);
 await wait(`document.querySelector('[data-save]')?.disabled===false`);await click('[data-save]');await has('网关策略已保存');
 await click('[data-kind=thread]');await wait(`!!document.querySelector('[data-target]')`);
 await b.eval(`(()=>{let n=document.querySelector('[data-target]');n.value=${JSON.stringify(binding.id)};n.dispatchEvent(new Event('change'))})()`);
 await wait(`!!document.querySelector('[data-plan]')`);await click('[data-plan]');await wait(`!!document.querySelector('[data-execute]')`);await shot('thread');await b.eval(`document.querySelector('[data-plan-result]').scrollIntoView({block:'center',behavior:'instant'})`);await shot('originals');
 await b.eval(`window.confirm=()=>false`);await click('[data-execute]');assert.equal(fs.readFileSync(file,'utf8'),original);
 await click('[data-trim]');await wait(`!!document.querySelector('[data-type=items]')`);await shot('trim');
 await click('[data-type=items]');await click('[data-body] [data-save]');await wait(`!!document.querySelector('[data-cut]')`);await click('[data-cut]');assert.equal(fs.readFileSync(file,'utf8'),original);
 await b.eval(`window.confirm=()=>true;window.prompt=()=>"永久裁剪"`);await click('[data-cut]');await has('已裁剪，裁剪后的重建备份已核实');
 assert.ok(!fs.readFileSync(file,'utf8').includes('向东走'));
 await b.eval(`MemoryShell.navigate('workshop','context')`);await has('上次重建');await shot('context');
});
