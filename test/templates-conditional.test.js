const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {execFileSync}=require('node:child_process');

test('SM-11: validate/set/reset through CLI, effective miner prompts and old-global conflict',async t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'stmem-template-test-'));
  process.env.HOME=process.env.USERPROFILE=home;
  const stone=path.join(home,'.stone_memory');process.env.STMEM_DB_PATH=path.join(stone,'stone-memory.db');
  const {createMemory}=require('../src/services/memory-setup');
  const a=createMemory({label:'A'}),b=createMemory({label:'B'});
  assert.ok(a.directory.startsWith(home+path.sep));
  const server=await require('../src/web/server').startWebServer({port:0});
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    assert.equal(fs.realpathSync(home),home);assert.match(path.basename(home),/^stmem-template-test-/);
    fs.rmSync(home,{recursive:true,force:true});
  });
  const origin=`http://127.0.0.1:${server.address().port}`,headers={Origin:origin,'Content-Type':'application/json'};
  const url=(id=a.memoryId,task='feelings')=>`${origin}/api/libraries/${id}/mining/templates/${task}`;
  const summary=url(),feature=url(a.memoryId,'features');
  const get=async (address=summary)=>{
    const response=await fetch(address);assert.equal(response.status,200);
    const row=await response.json();assert.ok(!JSON.stringify(row).includes(home));return row;
  };
  const post=async (version,text,apply,status=200,extra={})=>{
    const body=JSON.stringify({version,text,apply,action:text==null?'reset':'set',...extra});
    const response=await fetch(summary,{method:'POST',headers,body});const result=await response.json();
    assert.equal(response.status,status,JSON.stringify(result));
    if(status===200)assert.deepEqual(result,{memoryId:a.memoryId,task:'feelings',valid:true,applied:apply});
  };
  const memoryDir=path.join(a.directory,'memory');
  const actual=()=>{
    const {MemoryMiner}=require('../src/services/memory-miner');
    const config=require('../src/config').getMemoryRuntimeConfig(a.memoryId);
    const miner=new MemoryMiner({memoryDir,threadId:a.memoryId,personaConfig:{...config,userName:config.user,aiName:config.ai}});
    try{return [miner._readOperationsPrompt(),miner._readFeatureOperationsPrompt()]}finally{miner.store.close()}
  };
  assert.equal((await fetch(summary.replace('templates/feelings','prompts'),{method:'PUT',headers,body:'{}'})).status,403);
  const first=await get(),initial=await actual();assert.equal(first.source,'scenario');assert.equal(first.fallbackText,first.defaultText);
  const legacyDir=path.join(stone,'prompt-overrides');fs.mkdirSync(legacyDir,{recursive:true});
  const legacy=path.join(legacyDir,'memory-miner-operations.md');fs.writeFileSync(legacy,'旧全局');
  const global=await get(),other=await get(url(b.memoryId)),facts=await get(feature);
  assert.equal(global.source,'legacy-global');assert.equal(global.text,'旧全局');
  await post(first.version,'过期',true,412);await post(other.version,'跨库',true,412);await post(facts.version,'跨任务',true,412);
  await post(global.version,'{badVariable}',true,422);await post(global.version,'新稿',false);
  await post(global.version,'正文',true,422,{file:'非法路径'});
  assert.deepEqual(await get(),global);assert.ok(!fs.existsSync(path.join(memoryDir,'prompt-overrides')));
  await post(global.version,'正文 {userName}',true);
  const local=await get();assert.equal(local.source,'memory');assert.equal(local.text,'正文 {userName}');assert.equal(local.fallbackText,'旧全局');
  const config=require('../src/config').getMemoryRuntimeConfig(a.memoryId);
  assert.deepEqual(actual(),['正文 '+(config.user||'用户'),initial[1]]);
  assert.deepEqual(await get(feature),facts);assert.deepEqual(await get(url(b.memoryId)),other);
  fs.writeFileSync(legacy,'新全局');await post(local.version,undefined,true,412);
  const updated=await get();assert.equal(updated.fallbackText,'新全局');await post(updated.version,undefined,false);assert.deepEqual(await get(),updated);
  await post(updated.version,undefined,true);assert.equal((await get()).source,'legacy-global');assert.equal(actual()[0],'新全局');
  const last=await get();const file=path.join(home,'cli.md');fs.writeFileSync(file,'外部 CLI');
  execFileSync(process.execPath,[path.resolve(__dirname,'../bin/stmem'),'prompt','set','--memory',a.memoryId,'--task','feelings','--file',file,'--apply']);
  await post(last.version,'不能覆盖',true,412);assert.equal(actual()[0],'外部 CLI');
});
