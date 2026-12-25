const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const source=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const create=Function(source('workflows/imports.js')+';return fileImportFlow')();
const backend=process.env.SM20_BACKEND;
test('隔离 HTTP → CLI：两库、多文件、重导去重、保护检查和撤回保留备份',{skip:!backend},async t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'sm20-http-'));
  const env={...process.env};
  for(const key of Object.keys(env))delete process.env[key];
  Object.assign(process.env,{PATH:env.PATH,HOME:home,USERPROFILE:home,TMPDIR:home,STMEM_DB_PATH:path.join(home,'.stone_memory','stone-memory.db')});
  t.after(()=>{
    for(const key of Object.keys(process.env))delete process.env[key];
    Object.assign(process.env,env);assert.equal(fs.realpathSync(home),home);assert.ok(path.basename(home).startsWith('sm20-http-'));fs.rmSync(home,{recursive:true,force:true});
  });
  const config=require(backend+'/src/config');assert.ok(config.CONFIG_PATH.startsWith(home+'/'));
  const server=await require(backend+'/src/web/server').startWebServer({port:0}),base=`http://127.0.0.1:${server.address().port}`;
  t.after(()=>server.close());
  const send=async(s,o={})=>{
    const r=await fetch(base+'/api/'+s,{...o,headers:{...o.headers,Origin:base}});
    if(!r.ok)throw Object.assign(Error('HTTP '+r.status+' '+s.split('/')[0]),{status:r.status});return r.json();
  };
  const make=async name=>(await send('libraries',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({libraryName:name,ai:'山风',user:'小禾',scenario:'study'})})).library.memoryId;
  const a=await make('甲库'),b=await make('乙库');assert.ok(a&&b&&a!==b);
  const dir=config.getThreadDir(a);assert.ok(dir.startsWith(home+'/'));
  const ac=new AbortController();let state;
  const connect=Function(source('import-port.js')+';return fileImportPort')();
  let activeSession;
  const port=connect(a,(id,s,o)=>{activeSession=o.headers['X-Import-Session'];return send(`libraries/${id}/${s}`,o)},()=>{},ac.signal);
  const flow=create(a,port,ac.signal,s=>state=s);await flow.refresh();assert.ok(state.inventory);
  await flow.add([1,2].map(i=>new File([JSON.stringify([{timestamp:`2026-05-0${i}T10:00:00.000Z`,role:'user',content:'合成对话'+i}])],`合成${i}.json`)));
  assert.equal(state.count,2);await flow.apply();assert.equal(state.inventory.messages,2);assert.equal(state.receipts.length,2);assert.ok(state.receipts.every(x=>x.verified));
  const first=state.receipts[0].id,second=state.receipts[1].id;
  const batch=id=>state.inventory.batches.find(x=>x.id===id);
  await flow.history('again',batch(first),()=>true);assert.equal(state.receipts.at(-1).duplicates,1);assert.equal(state.inventory.messages,2);
  const full=path.join(dir,'memory','archive','full');
  const backup=()=>fs.readdirSync(full,{recursive:true}).filter(f=>fs.statSync(path.join(full,f)).isFile()).map(f=>fs.readFileSync(path.join(full,f)));
  const before=backup();assert.ok(before.length);
  await flow.history('revert',batch(first),()=>true);assert.equal(batch(first).status,'reverted');assert.equal(state.inventory.messages,1);assert.deepEqual(backup(),before);
  assert.equal((await port.inspect(second)).reversible,true);
  const store=new (require(backend+'/src/storage/memory-store').MemoryStore)({memoryDir:path.join(dir,'memory'),threadId:a});
  try{
    store.db.prepare(`INSERT INTO mining_jobs(id,thread_id,source_date,mode,trigger_type,publish_strategy,status,created_at) VALUES ('test',?,?,'full','cli','auto','running',?)`).run(a,'2026-05-02',new Date().toISOString());
    assert.equal((await port.inspect(second)).reversible,false);await assert.rejects(port.revert(second));
    store.db.prepare(`UPDATE mining_jobs SET status='cancelled' WHERE id='test'`).run();
    store.db.prepare(`INSERT INTO mining_day_state(thread_id,source_date,status,completed_at,updated_at) VALUES (?,?,'completed',?,?)`).run(a,'2026-05-02','2099-01-01','2099-01-01');
  }finally{store.close()}
  await flow.history('revert',batch(second),()=>true);assert.match(state.notice,/不能撤回/);await assert.rejects(port.revert(second));assert.equal((await port.list()).messages,1);
  const probe=await port.upload(new File([JSON.stringify([{timestamp:'2026-05-03T10:00:00.000Z',role:'user',content:'合成预览'}])],'隔离.json'));
  const previewHeaders={'X-Import-Session':activeSession,'X-Import-Token':probe.token};
  await assert.rejects(send(`libraries/${b}/imports/page?page=1`,{headers:previewHeaders}),{status:410});
  await assert.rejects(send(`libraries/${a}/imports/page?page=1`,{headers:{...previewHeaders,'X-Import-Session':'0'.repeat(32)}}),{status:410});
  await assert.rejects(port.apply([probe.token,'00000000-0000-0000-0000-000000000000']),{status:410});
  assert.equal((await port.page(probe.token,1)).token,probe.token);
  assert.equal((await port.list()).messages,1);
  assert.equal((await send(`libraries/${b}/imports`)).batches.length,0);
});
function setup(id='A'){
  const ac=new AbortController(),calls=[],batches=[],states=[];
  const port={
    list:async()=>({batches:batches.slice()}),upload:async f=>port.page(f.name,1),
    page:async(token,page)=>({token,page,totalPages:2,rows:[]}),
    async apply(tokens){calls.push(tokens);return {fileResults:tokens.map(token=>{batches.push({id:token,status:'applied'});return {status:'applied',batch:{batchId:token}}})}},
    invalidate:()=>calls.push('invalidate:'+id),
    inspect:async batchId=>({batchId,reversible:true,protectedDates:[],remainingMessages:2}),
    revert:async batchId=>{calls.push('revert');batches[0].status='reverted';return {batchId,removed:2}}
  };
  const flow=create(id,port,ac.signal,s=>states.push(s));
  return {flow,ac,port,calls,batches,states,last:()=>states.at(-1),async ready(){await flow.refresh();await flow.add([{name:'a'},{name:'b'}])}};
}
test('整组预检：第二个凭据过期时零写',async()=>{
  const x=setup();await x.ready();const page=x.port.page;x.port.page=(t,n)=>t==='b'?Promise.reject(Error()):page(t,n);
  await x.flow.apply();assert.deepEqual(x.calls,[]);assert.match(x.last().notice,/未提交/);
});
test('第二个文件拒绝不重放第一个；刷新失败只重读',async()=>{
  const x=setup();await x.ready();const {apply,list}=x.port;
  x.port.apply=async tokens=>{const result=await apply(tokens.slice(0,1));result.fileResults.push({status:'not_submitted'});return result};x.port.list=async()=>{throw Error()};
  await x.flow.apply();assert.match(x.last().notice,/刷新失败/);await x.flow.apply();
  x.port.list=list;await x.flow.refresh();assert.equal(x.last().receipts[0].verified,true);assert.equal(x.last().count,0);
  assert.deepEqual(x.calls,[['a'],'invalidate:A']);
});
test('断连后不重发，跨库并行，离页后不再写余下文件或渲染',async()=>{
  const x=setup(),y=setup('B');await x.ready();await y.ready();
  let done,start;const wait=new Promise(r=>start=r);x.port.apply=()=>new Promise(resolve=>{done=resolve;start()});
  const active=x.flow.apply();await wait;const other=setup();await other.flow.refresh();assert.match(other.last().notice,/尚未完成/);
  x.ac.abort();const length=x.states.length;
  y.port.apply=async t=>{y.calls.push(t);throw Error()};await y.flow.apply();await y.flow.refresh();await y.flow.apply();
  assert.match(y.last().notice,/未知/);assert.deepEqual(y.calls,[['a','b'],'invalidate:B']);
  done({fileResults:[{status:'applied',batch:{batchId:'a'}},{status:'not_submitted'}]});await active;assert.equal(x.states.length,length);assert.deepEqual(x.calls,['invalidate:A']);
});
test('保护日期、撤回取消和执行后核对',async()=>{
  const x=setup();await x.ready();await x.flow.apply();const b=x.batches[0],inspect=x.port.inspect;
  x.port.inspect=async()=>({...await inspect(b.id),protectedDates:['2026-01-01']});
  await x.flow.history('revert',b,()=>true);assert.match(x.last().notice,/不能撤回/);x.port.inspect=inspect;
  await x.flow.history('revert',b,()=>false);assert.ok(!x.calls.includes('revert'));
  await x.flow.history('revert',b,()=>true);assert.equal(x.last().receipts.at(-1).verified,true);assert.equal(b.status,'reverted');
});
test('320px 合成界面：多选、翻页、取消、导入、重导、撤回和失败提示',{skip:!process.env.SM20_BROWSER},async t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'sm20-'));const browser=require('./chrome-helper.js')(home);
  t.after(async()=>{if(browser.child.exitCode===null){const closed=new Promise(r=>browser.child.once('exit',r));browser.child.kill();await closed}assert.equal(fs.realpathSync(home),home);assert.ok(path.basename(home).startsWith('sm20-'));fs.rmSync(home,{recursive:true,force:true})});
  await browser.open('about:blank');await browser.send('Emulation.setDeviceMetricsOverride',{width:320,height:800,mobile:true,deviceScaleFactor:1});
  const run=browser.eval;
  await run(`document.head.innerHTML='<meta name="viewport" content="width=device-width, initial-scale=1"><style></style>';document.querySelector('style').textContent=${JSON.stringify('*{box-sizing:border-box}'+source('theme.css')+source('app-shell.css'))};
    const esc=x=>String(x).replaceAll('<','&lt;'),MemoryAPI={invalidate(){}},batches=[],calls=[];
    let agree=false;window.confirm=()=>agree;
    window.MemoryHTTPRoutes={async importFile(id,path,o){
      calls.push(path);if(id!=='A')throw Error();
      if(path==='imports'&&!o.method)return {messages:batches.length,dates:1,batches};
      if(path==='imports/preview'||path.includes('?page=')){
        if(o.body?.name==='bad')throw Error();const token=o.body?.name||o.headers['X-Import-Token'];
        return {token,format:'JSON',totalRows:2,valid:2,page:path.endsWith('=2')?2:1,totalPages:2,rows:[{timestamp:'2026-01-01',role:'user',context:'<img>'+('x'.repeat(100))}]};
      }
      if(path.endsWith('/revert')){const batchId=batches[0].id;if(JSON.parse(o.body).apply){batches[0].status='reverted';return {batchId,removed:1}}return {batchId,reversible:true,protectedDates:[],remainingMessages:1}}
       const record=sourceName=>{const batchId='batch'+batches.length;batches.push({id:batchId,status:'applied',sourceName,inserted:1,duplicates:0});return {batchId,sourceName,inserted:1,duplicates:0}};
       return path==='imports'?{fileResults:JSON.parse(o.body).importTokens.map(name=>({status:'applied',batch:record(name)}))}:{results:[record('重导文件')]};
    }};
    ${source('import-port.js')}\n${source('workflows/imports.js')}\n${source('import-view.js')}
    const click=k=>document.querySelector('[data-import='+k+']').click();
    mountFileImports(document.body,{id:'A',label:'合成库'},(a,b)=>'<h3>'+a+'</h3>'+b,new AbortController().signal);`);
  await run(`const dt=new DataTransfer();for(const name of ['a.json','b.json','bad'])dt.items.add(new File(['[]'],name));const input=document.querySelector('input');input.files=dt.files;input.onchange()`);
  assert.match(await run('document.body.innerText'),/未能识别/);assert.equal(await run('document.images.length'),0);
  await run(`click('next')`);assert.match(await run('document.body.innerText'),/2 \/ 2/);
  assert.equal(await run('document.documentElement.scrollWidth'),320);
  if(process.env.SM20_SHOT)fs.writeFileSync(process.env.SM20_SHOT,Buffer.from((await browser.send('Page.captureScreenshot')).data,'base64'),{flag:'wx'});
  await run(`click('apply')`);assert.equal(await run('batches.length'),0);await run(`agree=true;click('apply')`);assert.equal(await run('batches.length'),2);
  await run(`click('again')`);assert.match(await run('document.body.innerText'),/已有摘要不会自动/);await run(`click('revert')`);assert.equal(await run('batches[0].status'),'reverted');
});
