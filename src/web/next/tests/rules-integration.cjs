// 显式运行：先构建，再 STMEM_RULE_E2E=1 node --test tests/rules-integration.cjs
// 隔离 HOME，使用真实集合版本和并发写入，不伪造响应头。
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const browser=require('./chrome-helper.js');
const root=path.resolve(__dirname,'..');
test('真实网页 → 规则流程 → 隔离 HTTP → stmem rules → 回读',{skip:process.env.STMEM_RULE_E2E!=='1',timeout:45000},async t=>{
  const home=fs.mkdtempSync(path.join(root,'.rules-fixture-'));
  const old=process.env.HOME;process.env.HOME=process.env.USERPROFILE=home;process.env.STMEM_DB_PATH=path.join(home,'.stone_memory','stone-memory.db');
  let chrome,listener;
  t.after(async()=>{
    if(chrome&&chrome.exitCode===null&&chrome.signalCode===null){const done=new Promise(r=>chrome.once('exit',r));chrome.kill();await done}
    listener?.close();process.env.HOME=old;assert.equal(path.dirname(fs.realpathSync(home)),root);assert.match(path.basename(home),/^\.rules-fixture-[\w-]+$/);fs.rmSync(home,{recursive:true,force:true})});
  assert.equal(os.homedir(),home);
  const cfg=path.join(home,'.stone_memory');fs.mkdirSync(cfg);
  const backend=path.resolve(root,'../stone_memory/src');
  const server=await require(backend+'/web/server').startWebServer({host:'127.0.0.1',port:0});
  listener=server;
  const url='http://127.0.0.1:'+server.address().port;
  const {library}=await (await fetch(url+'/api/libraries',{method:'POST',headers:{Origin:url,'Content-Type':'application/json'},body:JSON.stringify({libraryName:'测试库',ai:'小山',user:'小风',scenario:'study'})})).json();
  const id=library.memoryId,endpoint=url+'/api/libraries/'+id+'/rules';
  assert.ok(require(backend+'/config').getMemoryContext(id).root.startsWith(home+'/'));
  const [handle]=server.listeners('request');server.removeListener('request',handle);
  let writes=0;
  server.on('request',(req,res)=>{
    const p=new URL(req.url,url).pathname;
    if(p==='/'&&req.url.includes('mock=rules')){res.setHeader('content-type','text/html;charset=utf-8');return res.end(fs.readFileSync(root+'/index.html'))}
    if(p==='/memories.json')return res.end(JSON.stringify({defaultMemoryId:'pilot',memories:[{id:'pilot',label:'测试库',counts:{},dataUrl:'fixture/mock'}]}));
    if(p==='/fixture/mock')return res.end(JSON.stringify({events:[],conversations:[],rules:[{id:'custom-1',title:'早安',text:'测试原稿',enabled:true}]}));
    if(p==='/'){res.setHeader('content-type','text/html;charset=utf-8');return res.end(fs.readFileSync(root+'/index.html','utf8').replace('<head>','<head><meta name="stone-service" content="same-origin">'))}
    if(/^\/v\/[\w.-]+\.(js|css)$/.test(p)||p==='/build.json'){
      res.setHeader('content-type',p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':'application/json');return res.end(fs.readFileSync(root+p));
    }
    if(/^\/assets\/wenkai\/[\w.-]+\.woff2$/.test(p)&&fs.existsSync(root+p))return res.end(fs.readFileSync(root+p));
    if(p.includes('/rules')&&req.method!=='GET')res.once('finish',()=>{if(res.statusCode===200)writes++});
    return handle(req,res);
  });
  const c=browser(home);chrome=c.child;
  await c.open(url+'/#/m/'+id+'/visual/rules');
  const wait=async expr=>{for(let i=0;i<120;i++){
    if(await c.eval('Boolean('+expr+')').catch(()=>false))return;
    await new Promise(r=>setTimeout(r,60));
  }throw Error(expr+' 超时 '+await c.eval('document.body.innerText.slice(-450)'))};
  await wait(`document.querySelector('[data-rule-content] button:not(:disabled)')`);
  const initial=(await (await fetch(endpoint)).json()).rows;
  const click=label=>c.eval(`[...document.querySelectorAll('${['编辑','停用','启用','删除'].includes(label)?'[data-rule-name="试点.md"]':'.sm-rules'} button')].find(x=>x.textContent==='${label}').click()`);
  const submit=text=>c.eval(`(()=>{const d=document.querySelector('dialog[open]');d.querySelector('input').value='试点.md';d.querySelector('textarea').value='${text}';d.querySelector('form').requestSubmit()})()`);
  await wait(`document.querySelector('.imp197-actions button:last-child:not(:disabled)')`);
  await click('新建或导入');await submit('测试原文');await wait(`document.querySelector('[data-rule-name="试点.md"] .sm-body')?.textContent==='测试原文'`);
  await click('新建或导入');await submit('同名冲突');await wait(`document.querySelector('dialog [role=status]')?.textContent.includes('名称已存在')`);assert.equal(writes,1);await click('取消');
  await click('编辑');
  const tag=(await fetch(endpoint)).headers.get('etag');assert.ok(tag);
  const concurrent=await fetch(endpoint,{method:'PUT',headers:{Origin:url,'If-Match':tag,'x-file-name':encodeURIComponent('试点.md')},body:'另一窗口改文'});
  assert.equal(concurrent.status,200);await submit('冲突草稿');
  await wait(`document.querySelector('dialog [role=status]')?.textContent.includes('核对新版本')`);
  assert.equal(await c.eval(`document.querySelector('dialog textarea').value`),'冲突草稿');assert.equal(writes,2);
  await click('取消');await click('重新读取');await wait(`document.querySelector('.rule-tools button:not(:disabled)')`);
  await click('编辑');await submit('修改后');await wait(`document.querySelector('[data-rule-name="试点.md"] .sm-body')?.textContent==='修改后'`);
  await click('停用');await wait(`document.querySelector('[data-rule-name="试点.md"] summary')?.textContent.includes('已停用')`);
  assert.equal(await c.eval(`RuleService.preview(MemoryShell.current()).then(rs=>rs.filter(r=>r.enabled&&r.id==="试点.md").length)`),0);
  assert.equal(await c.eval('document.documentElement.scrollWidth<=innerWidth'),true);
  await c.eval('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))))');
  if(process.env.RULE_SHOT==='1')fs.writeFileSync('/tmp/sm10-rules.png',Buffer.from((await c.send('Page.captureScreenshot')).data,'base64'));
  await click('启用');await wait(`document.querySelector('[data-rule-name="试点.md"] summary')?.textContent.includes('已启用')`);
  await c.eval('window.confirm=()=>false;void 0');await click('删除');assert.equal(writes,5);
  await c.eval('window.confirm=()=>true;void 0');await click('删除');await wait(`!document.querySelector('[data-rule-name="试点.md"]')`);
  assert.equal(writes,6);assert.deepEqual((await (await fetch(endpoint)).json()).rows,initial);
  await c.send('Page.navigate',{url:url+'/?mock=rules#/m/pilot/visual/rules'});
  await wait(`document.querySelector('.rule206 .sm-body')?.textContent==='测试原稿'`);
  await c.eval(`document.querySelector('.rule-tools button').click()`);await c.eval(`document.querySelector('dialog textarea').value='模拟改文';document.querySelector('dialog form').requestSubmit()`);
  await wait(`document.querySelector('.rule206 .sm-body')?.textContent==='模拟改文'`);
  await c.eval('window.beforeMockReload=true');await c.send('Page.reload');
  await wait(`!window.beforeMockReload && document.querySelector('.rule206 .sm-body')?.textContent==='模拟改文'`);
  assert.equal(await c.eval(`RuleService.preview(MemoryShell.current()).then(rs=>rs[0].text)`),'模拟改文');
  assert.equal(await c.eval(`localStorage.getItem('sm-rules206:pilot')`),null);assert.equal(writes,6);
});
