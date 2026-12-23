'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const box=require('../src/outbox');
const marker='Synthetic private body and tool argument';
function fixture(t){const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'outbox-retention-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));return {dataDir,resolveDataPath:name=>path.join(dataDir,name)};}
const key=i=>Number(i).toString(16).padStart(64,'0');
const turn=(status,now=Date.now())=>({session:'fixture',requestId:'request',fingerprint:'fingerprint',status,responseAt:new Date(now).toISOString(),response:{id:'fixture',created:1,choices:[{message:{content:marker}}],usage:{prompt_tokens:3,private:marker}},rows:[{role:'assistant',content:marker}],stream_events:[marker]});
function legacy(ctx,i,value){fs.writeFileSync(ctx.resolveDataPath('turn-'+key(i)+'.json'),JSON.stringify(value),{mode:0o600});}

test('success immediately scrubs rows, response, tool parameters and stream events',t=>{
 const c=fixture(t);box.save(c,key(1),turn('completed'));
 const raw=fs.readFileSync(c.resolveDataPath('turn-'+key(1)+'.json'),'utf8');assert.doesNotMatch(raw,/Synthetic private|stream_events|"rows"|"response"/);
 const saved=JSON.parse(raw);assert.equal(saved.responseMeta.id,'fixture');assert.equal(saved.responseMeta.usage.prompt_tokens,3);assert.equal(saved.responseMeta.usage.private,undefined);
 if(process.platform!=='win32')assert.equal(fs.statSync(c.resolveDataPath('turn-'+key(1)+'.json')).mode&0o777,0o600);
});
test('migration scrubs successful legacy bodies and indexes only metadata',t=>{
 const c=fixture(t);legacy(c,1,turn('completed'));assert.equal(box.summary(c).needsCleanup,true);
 assert.equal(box.cleanup(c).scrubbed,1);assert.doesNotMatch(fs.readFileSync(c.resolveDataPath('outbox-index.json'),'utf8'),/Synthetic private/);
 // Status must not read the reply file, even if it later becomes unreadable JSON.
 fs.writeFileSync(c.resolveDataPath('turn-'+key(1)+'.json'),'not JSON');assert.equal(box.summary(c).turns.length,1);
});
test('tool reply expiry scrubs arguments and releases the prepared memory block first',t=>{
 const c=fixture(t),now=Date.now();legacy(c,1,turn('continued',now-601000));let releases=0;
 box.cleanup(c,{now,onRelease:value=>{assert.equal(value.requestId,'request');releases++;}});
 const saved=box.read(c,'turn-'+key(1)+'.json');assert.equal(saved.status,'continued_expired');assert.equal(saved.response,undefined);assert.equal(saved.rows,undefined);assert.equal(releases,1);
});
test('recent tool replies remain replayable and pending imports never lose recovery text',t=>{
 const c=fixture(t),now=Date.now();legacy(c,1,turn('continued',now));legacy(c,2,turn('import_pending',now-40*86400000));legacy(c,3,turn('calling',now-40*86400000));
 box.cleanup(c,{now});assert(box.read(c,'turn-'+key(1)+'.json').response);
 assert.equal(box.read(c,'turn-'+key(2)+'.json').rows[0].content,marker);
 assert.equal(box.read(c,'turn-'+key(3)+'.json').status,'calling');assert.equal(box.summary(c).turns.length,3);
});
test('terminal TTL and count bounds remove only disposable metadata',t=>{
 const c=fixture(t),now=Date.now();legacy(c,0,turn('failed',now-31*86400000));
 for(let i=1;i<=1003;i++)legacy(c,i,turn('completed',now));
 fs.writeFileSync(c.resolveDataPath('archive.json'),marker);
 box.cleanup(c,{now});assert.equal(box.summary(c).turns.length,box.POLICY.maxTurns);
 assert.equal(fs.readFileSync(c.resolveDataPath('archive.json'),'utf8'),marker);
});
test('full protected outbox refuses admission instead of losing imports or unknown calls',t=>{
 const c=fixture(t);for(let i=1;i<=box.POLICY.maxTurns;i++)legacy(c,i,turn(i%2?'calling':'import_pending'));
 box.cleanup(c);assert.throws(()=>box.save(c,key(2000),turn('calling')),/capacity/);
 assert.equal(box.summary(c).turns.length,box.POLICY.maxTurns);
});
test('cleanup and save fail safely under another writer lock',t=>{
 const c=fixture(t);fs.writeFileSync(c.resolveDataPath('outbox.lock'),'');assert.throws(()=>box.cleanup(c),/busy/);assert.throws(()=>box.save(c,key(1),turn('calling')),/busy/);
});
