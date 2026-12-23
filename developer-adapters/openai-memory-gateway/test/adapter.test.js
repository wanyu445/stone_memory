'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const store=require('../src/store'),manage=require('../src/manage');
const {convert}=require('../src/import-converter');
const {inside}=require('../../../src/services/developer-adapter-runtime');
function ctx(t){const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'adapter-unit-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));return {dataDir,resolveDataPath:r=>inside(dataDir,r),runCore:()=>({}),memoryId:'synthetic'};}
test('keys are scoped, hashed, redacted and immediately revoked on rotation',t=>{
 const c=ctx(t);const first=manage.run(c,{action:'create',apply:true,payload:{label:'Synthetic client',mode:'proxy',expectedRevision:0}});
 assert.equal(first.endpoints[0].tokenHash,undefined);assert.doesNotMatch(fs.readFileSync(c.resolveDataPath('connections.json'),'utf8'),new RegExp(first.token));
 const endpoint=store.read(c).endpoints[0];assert.equal(store.authenticates(endpoint,first.token),true);assert.equal(store.authenticates(endpoint,'wrong'),false);
 const next=manage.run(c,{action:'rotate',apply:true,payload:{endpointId:endpoint.id,expectedRevision:1}});
 assert.equal(store.authenticates(store.read(c).endpoints[0],first.token),false);assert.equal(store.authenticates(store.read(c).endpoints[0],next.token),true);
 assert.throws(()=>manage.run(c,{action:'toggle',apply:true,payload:{endpointId:endpoint.id,expectedRevision:0}}),/设置已变化/);
 assert.throws(()=>manage.run(c,{action:'rotate',apply:false,payload:{}}),/apply/);
});
test('protocol conversion excludes system memory, keeps stable identity and rejects partial/tool records',()=>{
 const input={schemaVersion:1,conversationId:'fixture-window',messages:[{externalId:'system',role:'system',content:'excluded'},{externalId:'u1',role:'user',content:'Synthetic question',timestamp:'2026-01-02T08:00:00+08:00'},{externalId:'a1',role:'assistant',content:'Synthetic answer',timestamp:'2026-01-02T08:00:01+08:00'}]};
 const converted=convert(input);assert.deepEqual(converted.excluded,['system']);assert.equal(converted.turns[0].rows[0].timestamp,'2026-01-02T00:00:00.000Z');assert.deepEqual(convert(input),converted);
 assert.throws(()=>convert({...input,messages:input.messages.slice(0,2)}),/Incomplete/);
 assert.throws(()=>convert({...input,messages:[{...input.messages[1],role:'tool'}]}),/text/);
 assert.throws(()=>convert({...input,messages:[input.messages[1],input.messages[1]]}),/duplicate/);
});
test('entry and private data paths reject traversal and symlinks',t=>{
 const c=ctx(t);assert.throws(()=>inside(c.dataDir,'../secret'),/escapes/);assert.throws(()=>inside(c.dataDir,'C:\\private'),/Invalid/);
 const target=path.join(c.dataDir,'file');fs.writeFileSync(target,'fixture');try{fs.symlinkSync(target,path.join(c.dataDir,'link'));assert.throws(()=>inside(c.dataDir,'link'),/symlinks/);}catch(error){if(error.code!=='EPERM')throw error;}
});
