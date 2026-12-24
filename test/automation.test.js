'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const home=fs.mkdtempSync(path.join(os.tmpdir(),'sm05-'));
process.env.HOME=process.env.USERPROFILE=home;
delete process.env.STMEM_DB_PATH;
const {CONFIG_PATH,getMemoryContext}=require('../src/config');
const stone=path.join(home,'.stone_memory');
assert.equal(CONFIG_PATH,path.join(stone,'stmem.json'));
const {startWebServer}=require('../src/web/server');
const {processCommand}=require('../src/lib/process-identity');
const {overview,ensureSupervisor}=require('../src/services/automation');
const cli=(...args)=>execFileSync(process.execPath,[path.resolve(__dirname,'../bin/stmem'),...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']});
const read=file=>fs.readFileSync(file,'utf8');
const load=file=>JSON.parse(read(file));
const file=(id,name='watcher.json')=>path.join(getMemoryContext(id).root,name);
const pidFile=path.join(stone,'watcher.pid');
const wait=async predicate=>{for(let i=0;i<500;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,100))}assert.fail('等待进程状态超时')};
function memory(configured=true){
  const id=JSON.parse(cli('memory','create')).memory.memoryId;
  if (configured) fs.writeFileSync(file(id,'memory.json'),JSON.stringify({...load(file(id,'memory.json')),ai:'示例',user:'用户',purpose:'study',miner:{mode:'api',apiProfile:'fixture'}}));
  return id;
}
function terminate(pid,marker,signal='SIGTERM'){
  assert.ok(processCommand(pid).includes(marker));
  if(process.platform==='linux')assert.ok(read(`/proc/${pid}/environ`).split('\0').includes(`HOME=${home}`));
  process.kill(pid,signal);
}
async function stop(){
  if(!overview().supervisor.running)return;
  const pid=Number(read(pidFile));
  terminate(pid,'watcher-supervisor.js');
  await wait(()=>!processCommand(pid)&&!fs.existsSync(pidFile));
}
test.after(async()=>{
  await stop();
  assert.equal(fs.realpathSync(home),home);assert.ok(path.basename(home).startsWith('sm05-'));
  fs.rmSync(home,{recursive:true,force:true});
});
const set=(id,key,value,...rest)=>JSON.parse(cli('watcher','set','--memory',id,'--'+key,value,'--auto-worker',...rest));
test('CLI 校验及应用均不启动进程；独立保留织梦、插件、压缩和 profile',()=>{
  const a=memory(),b=memory();
  const snapshot=[CONFIG_PATH,file(a,'memory.json'),file(b)].map(read);
  assert.equal(set(a,'miner','on').applied,false);assert.equal(overview(a).enabled,false);
  for(const module of ['dream','dev-sample']){
    cli('watcher','set','--memory',a,'--'+module,'on');
    set(a,'compression','on','--apply');set(a,'archive','off','--apply');
    assert.equal(overview(a).modules.compression,true);
    set(a,'compression','off','--apply');assert.equal(overview(a).enabled,true);
    assert.equal(load(file(a)).modules[module],true);
    cli('watcher','set','--memory',a,'--'+module,'off');
  }
  assert.deepEqual(ensureSupervisor({start(){throw Error('模拟失败')}}),{startFailed:true});
  set(a,'miner','off','--apply');assert.equal(overview(a).enabled,false);
  assert.deepEqual([CONFIG_PATH,file(a,'memory.json'),file(b)].map(read),snapshot);
  assert.equal(fs.existsSync(pidFile),false);
  assert.equal(set(a,'dream','on').applied,false);
  assert.equal(overview(a).modules.dream,false);
  set(a,'dream','on','--apply');assert.equal(overview(a).modules.dream,true);
  assert.equal(overview(a).enabled,true);assert.equal(overview(b).modules.dream,false);
  set(a,'dream','off','--apply');assert.equal(overview(a).enabled,false);
  assert.equal(fs.existsSync(pidFile),false);
  assert.throws(()=>set(a,'unknown','on','--apply'));
});
test('隔离 HTTP → CLI → 唯一 supervisor → worker：拒绝跨库和伪造、崩溃恢复、停机不留孤儿',async t=>{
  const a=memory(),b=memory(),draft=memory(false);
  const before=read(file(b)),settings=read(file(a,'memory.json')),profiles=read(CONFIG_PATH);
  const server=await startWebServer({port:0});t.after(()=>server.close());
  const base=`http://127.0.0.1:${server.address().port}`;
  async function request(id,body,expected=200){
    const response=await fetch(base+(id?`/api/libraries/${id}/automation`:'/api/automation'),body?{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
    const data=await response.json();assert.equal(response.status,expected,JSON.stringify(data));
    assert.doesNotMatch(JSON.stringify(data),/fixture|\.stone_memory|pid|sessionRoot|supervisorPid/);return data;
  }
  const on={module:'archive',enabled:true};
  await request(draft,on,409);await request('missing',on,404);await request(null,on,405);
  for(const extra of [{module:'unknown'},{enabled:'false'},{memoryId:b},{apiProfile:'fixture'},{watcherEnabled:true}]) await request(a,{...on,...extra},400);
  assert.equal((await request()).supervisor.running,false);assert.equal(fs.existsSync(pidFile),false);
  fs.writeFileSync(pidFile,String(process.pid));
  fs.writeFileSync(file(a,'watcher-state.json'),JSON.stringify({pid:process.pid,status:'running',threadId:a}));
  assert.equal((await request(a)).running,false);assert.equal((await request()).supervisor.running,false);
  const lock=path.join(stone,'.watcher-supervisor.lock');fs.mkdirSync(lock);fs.writeFileSync(path.join(lock,'owner.json'),JSON.stringify({pid:process.pid}));fs.utimesSync(lock,1,1);
  assert.deepEqual(await request(a,on),{applied:true,memoryId:a,supervisorStarted:true});
  const pid=Number(read(pidFile));
  await wait(()=>overview(a).running && fs.existsSync(file(a,'.watcher.lock/owner.json')));
  assert.equal((await request()).supervisor.running,true);
  assert.deepEqual((await request(a)).modules,{archive:true,miner:false,compression:false,dream:false});
  assert.equal((await request(a,on)).supervisorStarted,false);assert.equal(Number(read(pidFile)),pid);
  await request(a,{module:'dream',enabled:true});
  assert.deepEqual((await request(a)).modules,{archive:true,miner:false,compression:false,dream:true});
  assert.equal((await request(b)).modules.dream,false);
  await request(a,{module:'dream',enabled:false});
  assert.equal((await request(a)).enabled,true);
  const state=file(a,'watcher-state.json'),first=load(state).pid;
  fs.writeFileSync(file(b,'watcher-state.json'),JSON.stringify({threadId:b,status:'running',pid:first}));
  assert.equal((await request(b)).running,false);
  terminate(first,`--thread ${a}`,'SIGTERM');
  await wait(()=>overview(a).running&&load(state).pid!==first);
  const second=load(state).pid;
  assert.equal(read(file(b)),before);assert.equal(read(file(a,'memory.json')),settings);assert.equal(read(CONFIG_PATH),profiles);
  await request(a,{...on,enabled:false});assert.equal((await request(a)).enabled,false);
  await wait(()=>!processCommand(second));
  await stop();assert.equal((await request()).supervisor.running,false);
  await request(a,{...on,enabled:false});assert.equal(fs.existsSync(pidFile),false);
  await request(a,on);await wait(()=>overview(a).running && fs.existsSync(file(a,'.watcher.lock/owner.json')));
  const last=load(state).pid;
  await stop();await wait(()=>!processCommand(last));
  assert.equal((await request(a)).running,false);assert.equal((await request(a)).enabled,true);
  assert.equal(fs.existsSync(pidFile),false);
});
test('同库并发单项不会覆盖；已保存但启动失败保持可回读',async t=>{
  const id=memory();
  const run=require('node:util').promisify(require('node:child_process').execFile);
  await Promise.all(['archive','miner','compression'].map(key=>run(process.execPath,[path.resolve(__dirname,'../bin/stmem'),'watcher','set','--memory',id,'--'+key,'on','--auto-worker','--apply'])));
  assert.deepEqual(overview(id).modules,{archive:true,miner:true,compression:true,dream:false});
  assert.equal(fs.existsSync(pidFile),false);
  fs.mkdirSync(pidFile);
  const server=await startWebServer({port:0});t.after(()=>server.close());
  const base=`http://127.0.0.1:${server.address().port}`;
  const url=base+`/api/libraries/${id}/automation`;
  const response=await fetch(url,{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({module:'miner',enabled:false})});
  assert.deepEqual(await response.json(),{applied:true,memoryId:id,startFailed:true});
  const actual=await (await fetch(url)).json();
  assert.equal(actual.running,false);assert.equal(actual.enabled,true);
  assert.deepEqual(actual.modules,{archive:true,miner:false,compression:true,dream:false});
});
