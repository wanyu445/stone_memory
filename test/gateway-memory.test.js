const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const core = path.resolve(__dirname, '..');
function fixture(t, { empty = false } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-gateway-test-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home, USERPROFILE: home }; delete env.NODE_TEST_CONTEXT;
  const cli = (args, input) => {
    if (input) { const file=path.join(home, 'batch.json');fs.writeFileSync(file,JSON.stringify(input));args=[...args,'--batch-file',file]; }
    const result=spawnSync(process.execPath,[path.join(core,'bin/stmem'),...args],{cwd:core,env,encoding:'utf8',timeout:60000});
    if(result.status!==0)throw new Error(result.stderr);
    return JSON.parse(result.stdout);
  };
  const memory=cli(['memory','create','--name','Synthetic gateway']).memory.memoryId;
  cli(['memory','settings','--memory',memory,'--apply'],{label:'Synthetic gateway',ai:'Synthetic AI',user:'Synthetic user',purpose:'coding',miner:{mode:'subagent'}});
  if (empty) return { home, memory, env, cli, gateway:(action,input,write=false)=>cli(['gateway',action,'--memory',memory,...(write?['--apply']:[])],input) };
  const rows=[{timestamp:'2026-01-01T10:00:00Z',role:'user',content:'Synthetic question'},{timestamp:'2026-01-01T10:00:01Z',role:'assistant',content:'Synthetic answer'}];
  const file=path.join(home,'import.json');fs.writeFileSync(file,JSON.stringify(rows));
  const imported=spawnSync(process.execPath,[path.join(core,'bin/stmem'),'import','--memory',memory,'--source',file,'--apply'],{cwd:core,env,encoding:'utf8'});
  assert.equal(imported.status,0,imported.stderr);
  const seed=`const {getThreadDir}=require('./src/config');const {MemoryStore}=require('./src/storage/memory-store');const path=require('path');const fs=require('fs');const s=new MemoryStore({memoryDir:path.join(getThreadDir(process.argv[1]),'memory'),threadId:process.argv[1]});const q=s.db.prepare('INSERT INTO feelings(id,thread_id,source_date,event_time,order_key,content,summary_mode,coarse_summary,importance,source,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');for(const [id,mode,body,coarse,importance] of [['older','daily','Synthetic older ordinary',null,4],['protected','daily','Synthetic protected anchor',null,1],['coarse','coarse','Excluded long body','Synthetic coarse summary',4],['hidden','hidden','Excluded hidden body',null,5]])q.run(id,process.argv[1],id==='older'?'2025-12-30':'2026-01-01',null,'1',body,mode,coarse,importance,'manual','2026-01-01','2026-01-01');s.close();fs.writeFileSync(path.join(getThreadDir(process.argv[1]),'memory/retain-config.json'),JSON.stringify({retain:{},eventAnchors:{protected:{}}}));`;
  const seeded=spawnSync(process.execPath,['-e',seed,memory],{cwd:core,env,encoding:'utf8'});assert.equal(seeded.status,0,seeded.stderr);
  return {home,memory,env,cli,gateway:(action,input,write=false)=>cli(['gateway',action,'--memory',memory,...(write?['--apply']:[])],input)};
}

test('cleaned gateway replies retain source identities and replay from the formal archive',t=>{
 const f=fixture(t),identity={session:'clean-chat',requestId:'clean-turn',userFingerprint:'fixture'};
 f.gateway('prepare',identity,true);
 const rows=[{timestamp:'2030-01-02T03:04:05Z',role:'user',content:'<thinking>User literal</thinking>',externalId:'fixture-user',conversationId:'source-chat'},
  {timestamp:'2030-01-02T03:04:06Z',role:'assistant',content:'<details><summary>思考过程</summary>Private thought</details>Visible reply',externalId:'fixture-assistant',conversationId:'source-chat'}];
 assert.equal(f.gateway('complete',{...identity,rows},true).imported,true);
 const exported=f.gateway('export').rows;
 assert.equal(exported.at(-1).content,'Visible reply');assert.equal(exported.at(-1).externalId,'fixture-assistant');assert.equal(exported.at(-1).conversationId,'source-chat');
 assert.equal(f.gateway('replay',identity).content,'Visible reply');
 assert.equal(f.gateway('complete',{...identity,rows},true).replay,true);
 const dir=path.join(f.home,'.stone_memory/memories',f.memory,'gateway/receipts');
 const receipts=fs.readdirSync(dir).map(name=>JSON.parse(fs.readFileSync(path.join(dir,name),'utf8')));
 assert(receipts.every(row=>!row.rows&&!row.block));assert.doesNotMatch(JSON.stringify(receipts),/Private thought|Visible reply/);
});
test('releasing an intermediate tool turn drops the prepared memory block without importing',t=>{
 const f=fixture(t),identity={session:'tool-chat',requestId:'tool-turn',userFingerprint:'fixture'};
 f.gateway('prepare',identity,true);assert.equal(f.gateway('release',identity,true).released,true);
 const status=f.gateway('status');assert.equal(status.latest.status,'continued');assert.equal(status.lastDelivery,null);
 const dir=path.join(f.home,'.stone_memory/memories',f.memory,'gateway/receipts');
 assert(fs.readdirSync(dir).map(name=>JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'))).every(row=>!row.block));
});
test('first gateway preparation supports a configured memory with no conversation database', t => {
  const f=fixture(t,{empty:true});
  const block=f.gateway('prepare',{session:'empty-chat',requestId:'first-turn',modelId:'model-a',userFingerprint:'fixture'},true);
  assert.equal(block.schema,'stone-memory-block');
  assert.equal(block.stats.summaries,0);
  assert.equal(f.gateway('status').lastDelivery,null);
});
test('preview obeys hidden/coarse/protected semantics without registering a session or enabling mining',t=>{
  const f=fixture(t), block=f.gateway('preview',{settings:{summaryLimit:1,minImportance:4,characterBudget:0}});
  const text=block.messages.map(row=>row.content).join('\n');
  assert.match(text,/Synthetic protected anchor/);assert.doesNotMatch(text,/Excluded hidden body|Excluded long body/);
  assert.equal(f.gateway('status').connected,false);
  const watcher=JSON.parse(fs.readFileSync(path.join(f.home,'.stone_memory/memories',f.memory,'watcher.json')));
  assert.equal(watcher.enabled,false);
});
test('settings require the exact preview and sufficient protected character budget',t=>{
  const f=fixture(t), block=f.gateway('preview');
  assert.throws(()=>f.gateway('settings',{settings:block.settings,planHash:'stale'},true),/重新生成预览/);
  assert.throws(()=>f.gateway('preview',{settings:{summaryLimit:0,minImportance:0,characterBudget:1}}),/预算不足/);
  assert.equal(f.gateway('settings',{settings:block.settings,planHash:block.planHash},true).effective,'next_request');
  assert.throws(()=>f.gateway('settings',{settings:block.settings,planHash:block.planHash},true),/重新生成预览/);
});
test('complete imports only clean timestamped turns and replays without duplicate messages',t=>{
  const f=fixture(t), identity={session:'fixture-chat',requestId:'fixture-turn',modelId:'model-a',modelName:'Model A',userFingerprint:'synthetic'};
  f.gateway('prepare',identity,true);assert.equal(f.gateway('status').lastDelivery,null);
  const rows=[{timestamp:'2026-01-02T22:00:00+08:00',role:'user',content:'New synthetic user'},{timestamp:'2026-01-02T22:00:01+08:00',role:'assistant',content:'New synthetic assistant'}];
  assert.equal(f.gateway('complete',{...identity,rows},true).imported,true);
  assert.equal(f.gateway('complete',{...identity,rows},true).replay,true);
  assert.throws(()=>f.gateway('complete',{...identity,rows:[...rows.slice(0,1),{...rows[1],content:'Different output'}]},true),/collision/);
  const status=f.gateway('status');assert.equal(status.lastDelivery.status,'imported');assert.equal(status.pendingImports,0);
  const count=spawnSync(process.execPath,['-e',`const {getThreadDir}=require('./src/config');const {MemoryStore}=require('./src/storage/memory-store');const s=new MemoryStore({memoryDir:require('path').join(getThreadDir(process.argv[1]),'memory'),threadId:process.argv[1],readonly:true});console.log(s.listMessages().length);s.close()`,f.memory],{cwd:core,env:f.env,encoding:'utf8'});
  assert.equal(Number(count.stdout.trim()),4);
});
test('failed response does not become a successful injection and reused identities fail',t=>{
  const f=fixture(t), identity={session:'fixture-chat',requestId:'fixture-turn',modelId:'model-a',userFingerprint:'one'};
  f.gateway('prepare',identity,true);
  assert.throws(()=>f.gateway('prepare',{...identity,userFingerprint:'two'},true),/different input/);
  f.gateway('fail',identity,true);
  assert.equal(f.gateway('status').latest.status,'failed');assert.equal(f.gateway('status').lastDelivery,null);
});

test('character budget removes older ordinary summaries while preserving recent summaries and anchors',t=>{
  const f=fixture(t), recent=f.gateway('preview',{settings:{summaryLimit:2,minImportance:0,characterBudget:0}});
  const budget=f.gateway('preview',{settings:{summaryLimit:0,minImportance:0,characterBudget:recent.stats.characters}});
  assert.ok(budget.references.includes('protected'));
  assert.ok(budget.references.includes('coarse'));
  assert.ok(!budget.references.includes('older'));
  assert.ok(budget.stats.characters<=recent.stats.characters);
});

test('同日记忆在预览和记忆包中共用一个日期标题', t => {
  const f=fixture(t);
  for(const action of ['preview','pack']){
    const block=f.gateway(action,{settings:{summaryLimit:0,minImportance:0,characterBudget:0}});
    const text=block.messages.at(-1).content;
    assert.equal((text.match(/2026-01-01/g)||[]).length,1,`${action} 的同一日期标题只出现一次`);
    assert.equal((text.match(/2025-12-30/g)||[]).length,1,`${action} 的另一日期标题只出现一次`);
    assert.match(text,/2026-01-01\n/);
    assert.match(text,/Synthetic protected anchor/);
    assert.match(text,/Synthetic coarse summary/);
  }
});

test('pack shares gateway selection without archive content, even for explicit retain anchors', t => {
  const f = fixture(t);
  const dir = path.join(f.home, '.stone_memory/memories', f.memory, 'memory');
  const window = { startUtc: '2026-01-01T10:00:00Z', endUtc: '2026-01-01T10:00:02Z' };
  fs.writeFileSync(path.join(dir, 'retain-config.json'), JSON.stringify({ retain: { protected: window, hidden: window } }));
  const settings = { summaryLimit: 2, minImportance: 4, characterBudget: 0 };
  const preview = f.gateway('preview', { settings });
  assert.equal(preview.stats.retainedMessages, 2);
  assert.match(JSON.stringify(preview), /Synthetic question/);
  const pack = f.gateway('pack', { settings, includeOriginals: true });
  assert.deepEqual(pack.references, preview.references);
  assert.equal(pack.stats.retainedMessages, 0);
  assert.doesNotMatch(JSON.stringify(pack), /Synthetic question|Synthetic answer|Excluded|older/);
  assert.match(JSON.stringify(pack), /Synthetic coarse summary/);
  assert.throws(() => f.gateway('settings', { settings, planHash: pack.planHash }, true), /重新生成预览/);
  assert.equal(f.gateway('status').connected, false);
});
