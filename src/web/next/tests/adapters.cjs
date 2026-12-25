// node --test tests/adapters.cjs；只用合成数据，不依赖预览服务器。
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const source=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const memory={id:'a/b',dataUrl:'memory-data/a/data.json',snapshotAt:'v1'};
function api(fetch,routes){
  return vm.runInNewContext(source('api.js')+'\nMemoryAPI',{
    window:{MemoryHTTPRoutes:routes},document:{baseURI:'https://example.org/preview/8772/'},
    fetch,URL,structuredClone,
  });
}

test('缓存隔离、快照版本变化、显式失效及失败重试',async()=>{
  let calls=0;
  const client=api(async()=>++calls===1?new Response(null,{status:503}):Response.json({events:[]}));
  await assert.rejects(client.getMemoryData(memory),/503/);
  const [a,b]=await Promise.all([client.getMemoryData(memory),client.getMemoryData(memory)]);
  a.events.push({});assert.equal(b.events.length,0);assert.equal(calls,2);
  const next={...memory,snapshotAt:'v2'};
  await client.getMemoryData(next);assert.equal(calls,3);
  client.invalidate(next.id);await client.getMemoryData(next);assert.equal(calls,4);
  await assert.rejects(client.getMemoryData(next,{signal:AbortSignal.abort()}),{name:'AbortError'});
});

test('代理下按索引相对路径读取，拒绝跨域及未收录日期',async()=>{
  const date='2026-12-01';let url='days/one.json';
  const client=api(async p=>{
    if(p==='./memory-data/a/data.json')return Response.json({events:[],conversations:[{date,url}]});
    assert.equal(p,'./memory-data/a/days/one.json');return Response.json([{time:'13:05:00'}]);
  });
  assert.equal((await client.getLatestActivity(memory)).chatTime,'13:05:00');
  await assert.rejects(client.getDay(memory,'2026-12-02'),/索引/);
  url='https://other.example/day';client.invalidate();
  await assert.rejects(client.getDay(memory,date),/同源/);
});

test('HTTP 适配器仅依赖 ID，本机草稿不发请求',async()=>{
  const client=api(async p=>{assert.equal(p,'/data/a%2Fb');return Response.json({label:'测试'});},
    {getMemoryData:id=>'/data/'+encodeURIComponent(id)});
  assert.equal((await client.getMemoryData({id:'a/b'})).label,'测试');
  assert.equal((await client.getMemoryData({id:'draft',local:true})).events.length,0);
});

test('内存存储兼容旧键且服务商引用只扫描设置',()=>{
  const store=vm.runInNewContext(source('store.js')+'\nMemoryStore.create()');
  const keys=store.keys(memory.id);
  assert.equal(keys.settings,'sm-settings202:a%2Fb');
  assert.equal(keys.feelings,'sm-draft-feelings-v1:a/b');
  store.setItem(keys.settings,'{}');store.setItem(keys.rules,'{}');
  assert.deepEqual([...store.settingsKeys()],[keys.settings]);
});
