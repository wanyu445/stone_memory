const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

test('reader: isolated HTTP calendar, filters, stable focus and read-only storage', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'stone-reader-'));
  const dbPath = path.join(home,'.stone_memory','stone-memory.db');
  const env = {HOME:home,USERPROFILE:home,STMEM_DB_PATH:dbPath};
  for (const [name,value] of Object.entries(env)) {
    const prior = process.env[name];
    process.env[name] = value;
    t.after(() => { if (prior === undefined) delete process.env[name]; else process.env[name] = prior; });
  }
  t.after(() => {
    assert.equal(path.dirname(home),os.tmpdir());
    assert.ok(path.basename(home).startsWith('stone-reader-'));
    fs.rmSync(home,{recursive:true,force:true});
  });
  const {memoryId,directory} = JSON.parse(execFileSync(process.execPath,[path.resolve(__dirname,'../bin/stmem'),'memory','create','--name','Demo','--json'],{encoding:'utf8'})).memory;
  const { startWebServer } = require('../src/web/server');
  const { MemoryStore } = require('../src/storage/memory-store');
  const server = await startWebServer({port:0});
  t.after(() => new Promise(resolve => server.close(resolve)));
  async function get(kind, params={},status=200) {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/libraries/${memoryId}/reader?${new URLSearchParams({kind,...params})}`);
    const data = await res.json();
    assert.equal(res.status,status,JSON.stringify(data));
    return data;
  }
  assert.deepEqual((await get('calendar')).days,[]);
  assert.equal((await get('summaries',{focusId:'absent'})).focusMissing,true);
  assert.equal(fs.existsSync(dbPath),false);
  await get('__proto__',{},400);
  const memoryDir = path.join(directory,'memory');
  const store = new MemoryStore({memoryDir,threadId:memoryId});
  const date = '2026-01-02', timestamp = '2026-01-01T18:00:00.000Z';
  const messages = Array.from({length:42},(_,i)=>({timestamp,sourceDate:date,role:i===0?'assistant':'user',text:`消息${i}%_`}));
  store.insertMessages(messages);
  store.replaceDay(date,{feelings:[{id:'a',content:'锚点',importance:5},{id:'b',content:'其他',importance:3}],features:[{id:'f',category:'work',content:'工具',importance:3}]});
  store.replaceDay('2026-02-01',{feelings:[{id:'c',content:'锚点',importance:4}],features:[{id:'empty',category:'misc',content:'无日期',importance:2}]});
  store.db.prepare("UPDATE features SET source_date='' WHERE id='empty'").run();
  store.db.prepare(`UPDATE feelings SET summary_mode='hidden',coarse_summary='old',coarse_terms='["core"]' WHERE id='a'`).run();
  const ids = store.db.prepare('SELECT message_id FROM messages ORDER BY message_seq,message_id').pluck().all();
  store.close();
  const other = new MemoryStore({memoryDir,threadId:'other'});
  other.insertMessages(messages.slice(0,1));
  other.replaceDay(date,{feelings:[{id:'foreign',content:'锚点',importance:5}]});
  other.close();
  fs.mkdirSync(memoryDir,{recursive:true});
  fs.writeFileSync(path.join(memoryDir,'retain-config.json'),JSON.stringify({eventAnchors:{a:{},foreign:{}},retain:{a:{},b:{anchor:false}}}));
  const before = fs.readFileSync(dbPath);
  const cal = await get('calendar');
  assert.deepEqual(cal.days[0],{date,conversations:42,summaries:2,features:1,importance:5});
  assert.deepEqual(cal.anchorCounts,{event:1,retain:1,total:1});
  assert.deepEqual(cal.facetCounts,{work:1,misc:1});
  assert.equal(cal.days[1].conversations,0);
  const page = await get('conversations',{date,focusId:ids[20]});
  assert.equal(page.page,2);
  assert.equal(page.totalPages,3);
  assert.equal(page.focusMissing,false);
  assert.deepEqual(page.rows.map(r=>r.message_id),ids.slice(20,40));
  assert.equal((await get('conversations')).rows[0].message_id,ids.at(-1));
  assert.equal((await get('conversations',{date,role:'user',search:'%_'})).total,41);
  assert.equal((await get('conversations',{date,search:'_%',focusId:ids[20]})).focusMissing,true);
  assert.equal((await get('conversations',{date:'2026-01-01',focusId:ids[20]})).focusMissing,true);
  const result = await get('summaries',{month:'2026-01',search:'锚点'});
  assert.deepEqual(result.matchedDays,[{date,summaries:1},{date:'2026-02-01',summaries:1}]);
  assert.equal(result.total,1);
  assert.ok(result.rows[0].eventAnchor && result.rows[0].retainAnchor);
  for (const state of ['event','retain','hidden']) assert.equal((await get('summaries',{state,score:5})).total,1);
  for (const search of ['OLD','core']) assert.equal((await get('summaries',{search,anchorsOnly:1})).total,1);
  assert.equal((await get('features',{facet:'work',search:'工具'})).rows[0].id,'f');
  assert.equal((await get('features',{facet:'eat'})).total,0);
  const featureIndex = await get('featureIndex');
  assert.deepEqual(featureIndex.rows.map(r=>r.id).sort(),['empty','f']);
  assert.equal(featureIndex.rows.find(r=>r.id==='empty').source_date,'');
  assert.deepEqual(fs.readFileSync(dbPath),before);

  await t.test('SM-07: filtered selection and conditional HTTP → CLI edits', async () => {
    const fixture = new MemoryStore({memoryDir,threadId:memoryId});
    fixture.replaceDay('2026-03-01',{feelings:Array.from({length:25},(_,i)=>({id:`s${i}`,content:`测试${i}`,importance:4}))});
    fixture.db.prepare("UPDATE feelings SET summary_mode='coarse',coarse_summary='旧稿' WHERE id='b'").run();
    fixture.db.prepare("UPDATE feelings SET coarse_summary='留档' WHERE id='c'").run();
    fixture.close();
    const selected = await get('summarySelection',{score:4,month:'2026-03',search:'测试',page:2});
    assert.equal(selected.rows.length,25);
    assert.deepEqual(Object.keys(selected.rows[0]),['id','revision']);
    assert.deepEqual((await get('summarySelection',{anchorsOnly:1,state:'event'})).rows.map(r=>r.id),['a']);
    const read = async id => (await get('summaries',{focusId:id})).rows.find(r=>r.id===id);
    const item = async (id,action,text,extra={}) => ({id,revision:(await read(id)).revision,action,text,...extra});
    const post = async items => {
      const origin = `http://127.0.0.1:${server.address().port}`;
      const res = await fetch(`${origin}/api/libraries/${memoryId}/feelings/revise`,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({items})});
      const result = await res.json();
      assert.equal(res.status,200,JSON.stringify(result));
      return result;
    };
    const edit = await item('a','edit','人工稿');
    const batch = path.join(home,'validate.json');
    fs.writeFileSync(batch,JSON.stringify({items:[edit]}),{mode:0o600});
    const dry = JSON.parse(execFileSync(process.execPath,[path.resolve(__dirname,'../bin/stmem'),'memory','revise','--memory',memoryId,'--batch-file',batch,'--validate']));
    assert.deepEqual(dry.valid,['a']);
    assert.equal((await read('a')).content,'锚点');
    assert.deepEqual(await post([edit]),{memoryId,saved:['a'],failed:[],dates:[date]});
    const a = await read('a');
    assert.equal(a.source,'manual'); assert.equal(a.summary_mode,'hidden'); assert.equal(a.coarse_summary,'old');
    assert.ok(a.eventAnchor && a.retainAnchor);
    const injectable = () => require('../src/services/thread-rebuilder').loadInjectableFeelings(memoryDir,memoryId,{quiet:true});
    assert.equal(injectable().some(row=>row.id==='a'),false);
    assert.notEqual(a.revision,edit.revision);
    assert.deepEqual(await post([edit,await item('b','hide'),await item('c','hide'),{...edit,id:'foreign'},await item('s1','edit','  ')]),
      {memoryId,saved:['b','c'],failed:['a','foreign','s1'],dates:[date,'2026-02-01']});
    await post(await Promise.all(['a','b','c'].map(id=>item(id,'restore'))));
    assert.equal((await read('a')).summary_mode,'daily'); assert.equal((await read('a')).content,'人工稿');
    assert.equal((await read('b')).summary_mode,'coarse'); assert.equal((await read('c')).summary_mode,'daily');
    await post([await item('b','edit','改写后')]);
    assert.equal((await read('b')).summary_mode,'daily'); assert.equal((await read('b')).coarse_summary,'旧稿');
    assert.equal(injectable().find(row=>row.id==='a').content,'人工稿');
    assert.equal(injectable().find(row=>row.id==='b').content,'改写后');
    const beforeImportance = await read('c');
    const importance = await item('c','importance',undefined,{importance:5});
    assert.deepEqual((await post([{...importance,importance:6}])).failed,['c']);
    assert.deepEqual((await post([{...importance,importance:0}])).failed,['c']);
    assert.deepEqual((await post([importance])).saved,['c']);
    const afterImportance = await read('c');
    assert.equal(afterImportance.importance,5); assert.equal(afterImportance.source,'manual');
    assert.equal(afterImportance.content,beforeImportance.content); assert.equal(afterImportance.summary_mode,beforeImportance.summary_mode);
    assert.equal(afterImportance.coarse_summary,'留档'); assert.notEqual(afterImportance.revision,beforeImportance.revision);
    assert.deepEqual((await post([importance])).failed,['c']);
    assert.deepEqual((await post([{...await item('c','importance',undefined,{importance:2}),importance:2,text:'ignored'}])).saved,['c']);
    assert.equal((await read('c')).content,beforeImportance.content);
    await post([await item('c','edit','人工改文',{importance:4})]);
    assert.equal((await read('c')).content,'人工改文'); assert.equal((await read('c')).importance,4);
    const check = new MemoryStore({memoryDir,threadId:memoryId});
    try {
      assert.throws(()=>check.replaceDay(date,{feelings:[]}),/人工/);
      assert.throws(()=>check.applyCoarseWeek([{id:'a',coarseSummary:'错误',coreTerms:['错误']}]),/变化/);
    } finally { check.close(); }
    const row = selected.rows[0];
    const race = await Promise.all(['甲','乙'].map(text=>post([{...row,action:'edit',text}])));
    assert.equal(race.flatMap(r=>r.saved).length,1);
    assert.equal(race.flatMap(r=>r.failed).length,1);
  });

  await t.test('SM-08: exact cross-day pins, conflicts, hidden precedence, legacy preview and missing references',async()=>{
    const origin = `http://127.0.0.1:${server.address().port}`;
    const base = `${origin}/api/libraries/${memoryId}/feelings/`;
    const fixture = new MemoryStore({memoryDir,threadId:memoryId});
    fixture.insertMessages([{sourceDate:'2026-01-03',timestamp:'2026-01-03T01:30:00.000Z',role:'assistant',text:'跨日原文'}]);
    const last = fixture.db.prepare('SELECT message_id FROM messages WHERE thread_id=? AND source_date=?').pluck().get(memoryId,'2026-01-03');
    fixture.close();
    const file = path.join(memoryDir,'retain-config.json');
    const range = {startUtc:timestamp,endUtc:'2026-01-01T18:01:00.000Z'};
    fs.writeFileSync(file,JSON.stringify({retain:{b:range},eventAnchors:{}}));
    const read = async (id='a') => (await get('summaries',{focusId:id})).rows.find(row=>row.id===id);
    const stamp = async()=>{const {id,revision,anchorRevision} = await read(); return {id,revision,anchorRevision};};
    const post = async (body,route='pin')=>{
      const res = await fetch(base+route,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
      const result = await res.json(); assert.equal(res.status,200,JSON.stringify(result)); return result;
    };
    assert.deepEqual((await read('b')).retainRange,range);
    assert.equal((await get('retained',{id:'b'})).total,42);
    const before = fs.readFileSync(file);
    const selected = [...ids.filter((_,i)=>i%2===0),last];
    const payload = {...await stamp(),type:'retain',enabled:true,messageIds:[...selected].reverse()};
    const batch = path.join(home,'pin.json');
    fs.writeFileSync(batch,JSON.stringify(payload),{mode:0o600});
    const dry = JSON.parse(execFileSync(process.execPath,[path.resolve(__dirname,'../bin/stmem'),'memory','pin','--memory',memoryId,'--batch-file',batch,'--validate']));
    assert.deepEqual(dry.valid,['a']);
    for (const messageIds of [[],['gone'],[ids[0],'foreign']]) assert.deepEqual((await post({...payload,messageIds})).failed,['a']);
    assert.deepEqual(fs.readFileSync(file),before);
    assert.deepEqual((await post(payload)).saved,['a']);
    assert.deepEqual((await post(payload)).failed,['a']);
    assert.deepEqual((await read()).retainIds,selected);
    const page1 = await get('retained',{id:'a'}), page2 = await get('retained',{id:'a',page:2});
    assert.deepEqual([...page1.rows,...page2.rows].map(row=>row.message_id),selected);
    assert.equal(page1.missing,0); assert.ok(Number.isInteger(page1.rows[0].message_seq));
    const preview = await (await fetch(base+'retain-preview?id=a')).json();
    assert.deepEqual(preview.rows.filter(row=>row.selected).map(row=>row.message_id),selected);
    assert.deepEqual((await post({...await stamp(),type:'event',enabled:true})).saved,['a']);
    assert.deepEqual((await read()).retainIds,selected);
    assert.deepEqual((await read('b')).retainRange,range);
    const b = await read('b');
    await post({id:'b',revision:b.revision,anchorRevision:b.anchorRevision,type:'retain',enabled:false});
    const plan = ()=>require('../src/services/dsh-rebuild-plan').buildDshMemoryPlan(memoryId,{cutoffDate:'2026-02-01'});
    const active = plan(); assert.equal(active.retainedMessages,22); assert.ok(active.content.includes('跨日原文'));
    assert.ok(!active.content.includes('消息1%_')); assert.ok(!active.content.includes('人工稿'));
    assert.deepEqual(active.retainedDates,[date,'2026-01-03']);
    function dryRebuild(count) {
      const name = 'sm08-fixture';
      const timestamp = '2026-10-01T00:00:01Z';
      for (const provider of ['codex','claude']) {
        const script = provider === 'codex' ? 'rebuild-codex-thread.js' : 'rebuild-thread.js';
        const input = path.join(home,`${provider}-${name}.jsonl`);
        const rows = provider === 'codex' ? [
          {timestamp,type:'session_meta',payload:{id:name,base_instructions:'fixture'}},
          {timestamp,type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text:'sample'}]}}
        ] : [{timestamp,type:'user',sessionId:name,uuid:'a',parentUuid:null,message:{role:'user',content:'synthetic'}}];
        const original = rows.map(row=>JSON.stringify(row)).join('\n')+'\n';
        fs.writeFileSync(input,original);
        const output = execFileSync(process.execPath,[path.resolve(__dirname,'../scripts',script),'--thread',memoryId,'--dry-run','--window','1'],{
          encoding:'utf8',env:{...process.env,STMEM_REBUILD_THREAD_FILE:input,STMEM_REBUILD_SESSION_ROOT:home,STMEM_REBUILD_EXTERNAL_THREAD_ID:name}});
        assert.match(output,new RegExp(`Retained messages: ${count}\\b`));
        assert.equal(fs.readFileSync(input,'utf8'),original);
      }
    }
    dryRebuild(22);
    const old = await stamp();
    await post({items:[{...old,action:'hide'}]},'revise');
    assert.deepEqual((await post({...old,type:'event',enabled:false})).failed,['a']);
    assert.equal(plan().retainedMessages,0); assert.ok(!plan().content.includes('人工稿'));
    assert.ok((await read()).eventAnchor && (await read()).retainAnchor);
    await post({items:[{...await stamp(),action:'restore'}]},'revise');
    assert.equal(plan().retainedMessages,22);
    await post({...await stamp(),type:'event',enabled:false});
    assert.deepEqual((await read()).retainIds,selected);
    const trim = new MemoryStore({memoryDir,threadId:memoryId});
    trim.db.prepare('DELETE FROM messages WHERE thread_id=? AND message_id=?').run(memoryId,last); trim.close();
    assert.equal((await get('retained',{id:'a'})).missing,1);
    assert.equal(plan().blockers[0].feelingId,'a');
    await post({...await stamp(),type:'retain',enabled:false});
    assert.equal((await get('retained',{id:'a'})).total,0);
  });
});
