'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'stmem-windows-'));
process.env.HOME = process.env.USERPROFILE = home;
delete process.env.STMEM_DB_PATH;
const { execute } = require('../src/services/window-actions');
const { getMemoryContext, CONFIG_PATH } = require('../src/config');
assert.equal(CONFIG_PATH, path.join(home, '.stone_memory', 'stmem.json'));
const { applyBindingAdd } = require('../src/services/memory-binding-config');
const { MemoryStore } = require('../src/storage/memory-store');
const cli = (...args) => execFileSync(process.execPath,[path.resolve(__dirname,'../bin/stmem'),...args],{encoding:'utf8'});
test.after(()=>{if (fs.realpathSync(home)===home && path.basename(home).startsWith('stmem-windows-')) fs.rmSync(home,{recursive:true,force:true})});
function memory() { return JSON.parse(cli('memory','create')).memory.memoryId; }
function add(id, name, enabled=true) {
  const sessionRoot = path.join(home,'sessions',id);
  fs.mkdirSync(sessionRoot,{recursive:true});
  const file = path.join(sessionRoot,`rollout-${name}.jsonl`);
  fs.writeFileSync(file,[
    {timestamp:'2026-10-01T00:00:00Z',type:'session_meta',payload:{id:name,base_instructions:'fixture'}},
    {timestamp:'2026-10-01T00:00:01Z',type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text:'sample'}]}},
    {timestamp:'2026-10-01T00:00:02Z',type:'response_item',payload:{type:'message',role:'assistant',content:[{type:'output_text',text:name}]}}
  ].map(row=>JSON.stringify(row)).join('\n')+'\n');
  const { binding } = applyBindingAdd(id,{provider:'codex',externalThreadId:name,sessionRoot,enabled});
  return {bindingId:binding.id,file};
}
function apply(id,{action,bindingId,batchId,token}) {return execute(id,{action,bindingId,batchId,token},true)}
function storeFor(id) {return new MemoryStore({memoryDir:path.join(getMemoryContext(id).root,'memory'),threadId:id})}

test('纯列表不生成 DB、不迁移旧归属；跨操作和过期确认均拒绝',()=>{
  const id=memory();
  const db=path.join(home,'.stone_memory','stone-memory.db');
  const existed=fs.existsSync(db);
  assert.deepEqual(execute(id,null),{memoryId:id,primaryBindingId:null,bindings:[]});
  assert.equal(fs.existsSync(db),existed);
  const a=add(id,'one'), b=add(id,'two');
  const root=getMemoryContext(id).root;
  const state=path.join(root,'logs','rebuild-state.json');
  fs.mkdirSync(path.dirname(state),{recursive:true});fs.writeFileSync(state,'{"contextUsage":{"tokens":30}}');
  const before=fs.readFileSync(path.join(root,'bindings.json'),'utf8');
  const list=execute(id,null);
  assert.equal(list.primaryBindingId,a.bindingId);assert.equal(list.bindings.length,2);
  assert.ok(!JSON.stringify(list).includes(home));assert.equal(fs.readFileSync(state,'utf8'),'{"contextUsage":{"tokens":30}}');
  assert.equal(fs.readFileSync(path.join(root,'bindings.json'),'utf8'),before);
  assert.throws(()=>execute(id,{action:'remove',bindingId:a.bindingId}),/WINDOW_PRIMARY/);
  const preview=execute(id,{action:'disable',bindingId:b.bindingId});
  assert.throws(()=>apply(id,{...preview,action:'primary'}),/WINDOW_STALE/);
  assert.throws(()=>apply(id,{...preview,bindingId:a.bindingId}),/WINDOW_STALE/);
  apply(id,execute(id,{action:'primary',bindingId:b.bindingId}));
  assert.throws(()=>apply(id,preview),/WINDOW_STALE/);
  apply(id,execute(id,{action:'remove',bindingId:a.bindingId}));
  assert.equal(execute(id,null).bindings.length,1);assert.ok(fs.existsSync(a.file));
});

test('监听容量按正式规划，预览不修改，确认后重读',()=>{
  const id=memory();for(let i=0;i<5;i++)add(id,'old-'+i);
  const {bindingId,file}=add(id,'new-window',false);
  fs.utimesSync(file,10,10);
  assert.throws(()=>execute(id,{action:'enable',bindingId}),/WINDOW_CAPACITY/);
  fs.utimesSync(file,Date.now()/1000+60,Date.now()/1000+60);
  const plan=execute(id,{action:'enable',bindingId});assert.equal(plan.stoppedBindingIds.length,1);
  assert.equal(execute(id,null).bindings.find(b=>b.id===bindingId).enabled,false);
  apply(id,plan);const list=execute(id,null);
  assert.equal(list.bindings.filter(b=>b.enabled).length,5);
  assert.equal(list.bindings.find(b=>b.id===plan.stoppedBindingIds[0]).enabled,false);
});

test('历史确认绑定来源、去重范围、库、窗口、批次；保留其他消息及后挖掘保护',()=>{
  const id=memory(),other=memory(),a=add(id,'history-a'),b=add(id,'history-b'),c=add(other,'history-c');
  const plan=execute(id,{action:'import',bindingId:a.bindingId});assert.equal(plan.count,2);
  assert.ok(!JSON.stringify(plan).includes(home));
  fs.appendFileSync(a.file,'\n');assert.throws(()=>apply(id,plan),/WINDOW_STALE/);
  const first=apply(id,execute(id,{action:'import',bindingId:a.bindingId}));
  assert.equal(first.count,2);assert.throws(()=>execute(id,{action:'import',bindingId:a.bindingId}),/WINDOW_DUPLICATE/);
  const next=execute(id,{action:'import',bindingId:b.bindingId});assert.equal(next.duplicates,1);assert.equal(next.count,1);
  const second=apply(id,next);
  const revert={action:'revert',bindingId:a.bindingId,batchId:first.batchId};
  assert.throws(()=>execute(other,{...revert,bindingId:c.bindingId}),/WINDOW_BATCH/);
  assert.throws(()=>execute(id,{...revert,bindingId:b.bindingId}),/WINDOW_BATCH/);
  assert.throws(()=>execute(id,{...revert,batchId:'file-import'}),/WINDOW_BATCH/);
  const scope=execute(id,revert);assert.equal(scope.count,2);assert.equal(apply(id,scope).count,2);
  assert.throws(()=>apply(id,scope),/WINDOW_BATCH/);
  assert.deepEqual(execute(id,null).bindings[0].batches,[{id:first.batchId,status:'reverted',insertedCount:2}]);
  const store=storeFor(id);try{
    assert.equal(store.db.prepare('SELECT count(*) n FROM messages WHERE thread_id=?').get(id).n,1);
    store.setDayState('2026-10-01',{status:'completed',completedAt:new Date(Date.now()+10000).toISOString()});
  } finally {store.close()}
  assert.throws(()=>execute(id,{...revert,bindingId:b.bindingId,batchId:second.batchId}),/WINDOW_MINED/);
});

test('主副窗口都可直接重建，保留主项及监听状态，拒绝旧确认',()=>{
  const id=memory(),a=add(id,'origin'),b=add(id,'destination',false);
  const request={action:'rebuild',bindingId:b.bindingId};
  const original=execute(id,null);
  assert.deepEqual(original.bindings.map(x=>x.rebuildMode),['direct','direct']);
  assert.equal(getMemoryContext(id).watcherConfig.enabled,true);
  assert.throws(()=>execute(id,{...request,action:'switch'}),/WINDOW_INPUT/);
  const old=fs.readFileSync(b.file,'utf8');
  const plan=execute(id,request);assert.equal(fs.readFileSync(b.file,'utf8'),old);
  assert.equal(plan.rebuildMode,'direct');assert.ok(!JSON.stringify(plan).includes(home));
  assert.throws(()=>apply(id,{...plan,bindingId:a.bindingId}),/WINDOW_STALE/);
  fs.appendFileSync(b.file,'\n');assert.throws(()=>apply(id,plan),/WINDOW_STALE/);
  assert.throws(()=>execute(id,request,true),/WINDOW_STALE/);
  for (const [target,untouched] of [[b,a],[a,b]]) {
    const before=fs.readFileSync(target.file,'utf8'), other=fs.readFileSync(untouched.file,'utf8');
    const preview=execute(id,{action:'rebuild',bindingId:target.bindingId});
    const result=apply(id,preview);assert.equal(result.applied,true);assert.equal(result.rebuildMode,'direct');
    assert.deepEqual(execute(id,null),original);
    assert.equal(fs.readFileSync(untouched.file,'utf8'),other);
    assert.notEqual(fs.readFileSync(target.file,'utf8'),before);
    const backup=fs.readdirSync(path.dirname(target.file)).find(name=>name.startsWith(path.basename(target.file)+'.bak.'));
    assert.equal(fs.readFileSync(path.join(path.dirname(target.file),backup),'utf8'),before);
    assert.throws(()=>apply(id,preview),/WINDOW_STALE/);
  }
});

function claude(id,name){
  const sessionRoot=path.join(home,'claude',id);fs.mkdirSync(sessionRoot,{recursive:true});
  const file=path.join(sessionRoot,name+'.jsonl');
  const line={type:'user',sessionId:name,uuid:'a',parentUuid:null,timestamp:'2026-10-01T00:00:01Z',message:{role:'user',content:'synthetic'}};
  fs.writeFileSync(file,JSON.stringify(line)+'\n');
  const {binding}=applyBindingAdd(id,{provider:'claude',externalThreadId:name,sessionRoot});
  return {file,bindingId:binding.id};
}
test('Claude 主副窗口按选中 binding 入队，不替换已有请求，Codex 不清除同库队列',()=>{
  const {readQueue,DEFAULT_QUEUE_FILE}=require('../src/services/rebuild-queue');
  for (const primary of [true,false]) {
    const id=memory(), first=primary?claude(id,'claude-main'):add(id,'codex-main');
    const target=primary?first:claude(id,'claude-other');
    const other=claude(id,'claude-next-'+primary);
    const codex=primary?add(id,'codex-other'):first;
    const initial=execute(id,null);
    const before=fs.readFileSync(target.file,'utf8');
    const preview=b=>execute(id,{action:'rebuild',bindingId:b.bindingId});
    const plan=preview(target), conflict=preview(other),direct=preview(codex);
    assert.equal(plan.rebuildMode,'queue');
    const result=apply(id,plan);assert.equal(result.queued,true);assert.equal(result.rebuildMode,'queue');
    assert.equal(readQueue().find(row=>row.threadId===id).bindingId,target.bindingId);
    assert.equal(fs.readFileSync(target.file,'utf8'),before);assert.deepEqual(execute(id,null),initial);
    const queued=fs.readFileSync(DEFAULT_QUEUE_FILE,'utf8');
    assert.throws(()=>apply(id,conflict),/WINDOW_BUSY/);assert.throws(()=>apply(id,direct),/WINDOW_BUSY/);
    assert.equal(fs.readFileSync(DEFAULT_QUEUE_FILE,'utf8'),queued);
    if(!primary){
      const {claimQueuedRebuilds,finishQueuedRebuildClaim}=require('../src/services/rebuild-queue');
      const claim=claimQueuedRebuilds();assert.ok(claim.acquired);
      try {assert.throws(()=>apply(id,conflict),/WINDOW_BUSY/);assert.throws(()=>apply(id,direct),/WINDOW_BUSY/)}
      finally {finishQueuedRebuildClaim(claim)}
    }
  }
});

test('旧布局仅投影主窗口，列表不生成布局凭据或改动注册表',()=>{
  const { loadConfig } = require('../src/config');
  const { saveConfig } = require('../src/services/thread-setup');
  const id='legacy-only';
  saveConfig({...loadConfig(),[id]:{runtime:'codex',purpose:'study',sessionDir:home,externalThreadId:'legacy-session'}});
  const before=fs.readFileSync(CONFIG_PATH,'utf8');
  const list=execute(id,null);
  assert.equal(list.bindings.length,1);
  assert.equal(list.bindings[0].readOnly,true);
  assert.equal(list.bindings[0].canImport,false);
  assert.equal(list.bindings[0].rebuildMode,null);
  assert.ok(!JSON.stringify(list).includes(home));
  assert.throws(()=>execute(id,{action:'disable',bindingId:list.primaryBindingId}),/WINDOW_READ_ONLY/);
  assert.equal(fs.readFileSync(CONFIG_PATH,'utf8'),before);
  assert.equal(fs.existsSync(getMemoryContext(id).canonicalDir),false);
});

test('DSH 仅返回宿主指引模式，拒绝窗口 API 预览及写入',()=>{
  const id=memory(), sessionRoot=path.join(home,'dsh'),externalThreadId='host-window';
  const dir=path.join(sessionRoot,'fixture',require('../src/lib/dsh-session-storage').encodeDshSessionSegment(externalThreadId));
  fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,'session.v4.jsonl.zstd');fs.writeFileSync(file,'fixture');
  const {binding}=applyBindingAdd(id,{provider:'dsh',sessionRoot,externalThreadId});
  const row=execute(id,null).bindings[0];assert.equal(row.rebuildMode,'host');assert.ok(!Object.hasOwn(row,'canSwitch'));
  const request={action:'rebuild',bindingId:binding.id};
  assert.throws(()=>execute(id,request),/WINDOW_UNSUPPORTED/);
  assert.throws(()=>execute(id,{...request,token:'a'.repeat(64)},true),/WINDOW_UNSUPPORTED/);
  assert.equal(fs.readFileSync(file,'utf8'),'fixture');
});
