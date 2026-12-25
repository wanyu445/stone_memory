const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const exec=require('node:util').promisify(require('node:child_process').execFile);

test('SM-10: conditional HTTP and concurrent CLI writes share one protected collection',async t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'stmem-rules-test-'));
  process.env.HOME=process.env.USERPROFILE=home;
  process.env.STMEM_DB_PATH=path.join(home,'.stone_memory','stone-memory.db');
  const {createMemory}=require('../src/services/memory-setup');
  const A=createMemory({label:'A'}),B=createMemory({label:'B'});
  assert.ok(A.directory.startsWith(home+path.sep));
  const server=await require('../src/web/server').startWebServer({port:0});
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    assert.equal(fs.realpathSync(home),home);assert.match(path.basename(home),/^stmem-rules-test-/);
    fs.rmSync(home,{recursive:true,force:true});
  });
  const origin=`http://127.0.0.1:${server.address().port}`;
  const url=m=>`${origin}/api/libraries/${m.memoryId}/rules`;
  async function list(m=A){
    const res=await fetch(url(m));assert.equal(res.status,200);
    assert.equal(res.headers.get('x-rule-preconditions'),'collection-v1');
    const tag=res.headers.get('etag');assert.match(tag,/^"[0-9a-f]{64}"$/);
    const body=await res.json();assert.equal(body.version,tag);
    return {tag,rows:body.rows};
  }
  const name='试点.md',suffix='/'+encodeURIComponent(name);
  async function write(method,tag,status,body,route='',filename=name){
    const headers={Origin:origin,'x-file-name':encodeURIComponent(filename)};
    if(tag)headers['If-Match']=tag;
    const res=await fetch(url(A)+route,{method,headers,body});const result=await res.json();
    assert.equal(res.status,status,JSON.stringify(result));
    if(status===200)assert.equal(result.success,true);
    return result;
  }
  const first=await list(),other=await list(B);assert.notEqual(first.tag,other.tag);
  await write('POST',null,412,'正文');await write('POST','*',412,'正文');
  await write('POST',other.tag,412,'正文');await write('POST',first.tag,422,'正文','','../试点.md');
  await write('PUT',first.tag,409,'正文');assert.deepEqual(await list(),first);
  const defaults=first.rows.filter(r=>r.injected).map(r=>r.name);
  const imported=await write('POST',first.tag,200,'原文');assert.deepEqual(imported.enabled,[...defaults,name]);
  await write('POST',imported.etag,409,'覆盖');await write('DELETE',first.tag,412,undefined,suffix);
  assert.equal((await list()).rows.find(r=>r.name===name).content,'原文');
  const disabled=await write('POST',imported.etag,200,undefined,suffix+'/disable');assert.deepEqual(disabled.enabled,defaults);
  const updated=await write('PUT',disabled.etag,200,'人工修改');assert.deepEqual(updated.enabled,defaults);
  assert.deepEqual((await list()).rows,[...first.rows,{name,content:'人工修改',injected:false}]);
  const enabled=await write('POST',updated.etag,200,undefined,suffix+'/enable');assert.deepEqual(enabled.enabled,[...defaults,name]);
  const cli=(file,...flags)=>exec(process.execPath,[path.resolve(__dirname,'../bin/stmem'),'rules','update','--memory',A.memoryId,'--name',name,'--source',file,'--if-match',enabled.etag,...flags]);
  const files=['甲','乙'].map(text=>{const file=path.join(home,text+'.md');fs.writeFileSync(file,text);return file});
  assert.equal(JSON.parse((await cli(files[0],'--validate')).stdout).applied,false);
  assert.equal((await list()).tag,enabled.etag);
  const concurrent=await Promise.allSettled(files.map(file=>cli(file)));
  assert.equal(concurrent.filter(r=>r.status==='fulfilled').length,1);
  const final=await list();assert.equal(final.rows.find(r=>r.name===name).content,concurrent[0].status==='fulfilled'?'甲':'乙');
  await write('DELETE',final.tag,200,undefined,suffix);
  assert.deepEqual(await list(),first);assert.deepEqual(await list(B),other);
  const viaProxy=(method,tag,body,extra={})=>fetch(url(A),{method,headers:{Origin:origin,'Content-Type':'application/json; charset=utf-8',...(tag?{'If-Match':tag}:{}),...extra},body});
  const payload=JSON.stringify({name,content:'代理正文'});
  assert.equal((await viaProxy('POST',null,payload)).status,412);
  assert.equal((await viaProxy('POST',first.tag,'{')).status,422);
  assert.equal((await viaProxy('POST',first.tag,JSON.stringify({name:encodeURIComponent(name),content:'不应解码'}))).status,422);
  const created=await viaProxy('POST',first.tag,payload);assert.equal(created.status,200);
  assert.equal((await viaProxy('PUT',first.tag,payload)).status,412);
  const changed=await viaProxy('PUT',created.headers.get('etag'),JSON.stringify({name,content:'代理修改'}));
  assert.equal(changed.status,200);assert.equal((await list()).rows.find(r=>r.name===name).content,'代理修改');
  const raw=await viaProxy('PUT',changed.headers.get('etag'),payload,{'x-file-name':encodeURIComponent(name)});
  assert.equal(raw.status,200);assert.equal((await list()).rows.find(r=>r.name===name).content,payload);
});
