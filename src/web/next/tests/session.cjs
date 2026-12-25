const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
const make=Function(fs.readFileSync(require.resolve('../workflows/session.js'),'utf8')+'\nreturn createSessionWorkflow')();
const denied=()=>Object.assign(Error('拒绝'),{status:401});
const port={status:async()=>({enabled:true}),unlock:async()=>{}};
test('并发认证过期只解锁一次，读取各自重查，写入不重放',async()=>{
  let prompts=0,writes=0;
  const flow=make({port,askToken:async()=>{prompts++;return 'token'}});
  const read=id=>{let first=true;return flow.run(async()=>{if(first){first=false;throw denied()}return id})};
  const write=flow.run(async()=>{writes++;throw denied()},{write:true});
  assert.deepEqual(await Promise.all([read('A'),read('B'),assert.rejects(write,/未提交/)]),['A','B',undefined]);
  assert.equal(prompts,1);assert.equal(writes,1);
});
test('取消、503、断连不当作空清单，解锁失败可重新输入',async()=>{
  const fail=async()=>{throw denied()};let n=0;
  const flow=make({port:{...port,unlock:fail},askToken:async message=>{if(n++){assert.match(message,/无效/);return null}return 'wrong'}});
  await assert.rejects(flow.run(fail),/取消/);
  for(const msg of ['503','断连'])await assert.rejects(flow.run(async()=>{throw Error(msg)}),new RegExp(msg));
  assert.equal(n,2);
});
test('正式入口：浏览器提交错误令牌、取消、重试；提供令牌时回读清单和刷新选库',{skip:process.env.STMEM_AUTH_E2E!=='1'},async()=>{
  const home=fs.mkdtempSync('/tmp/sm-session-');
  const b=require('./chrome-helper.js')(home), ev=x=>b.eval(x);
  const wait=async x=>{for(let i=0;i<100;i++){if(await ev(`Boolean(${x})`).catch(()=>false))return;await new Promise(r=>setTimeout(r,100))}throw Error('等待超时：'+x)};
  const dialog='document.querySelector(".access-dialog")';
  const submit=token=>ev(`${dialog}.querySelector('input').value=${JSON.stringify(token)};${dialog}.querySelector('[type=submit]').click()`);
  try{
    await b.open(process.env.SM_LIVE_URL||'http://127.0.0.1:8772/');
    await b.send('Emulation.setDeviceMetricsOverride',{width:320,height:640,mobile:true,deviceScaleFactor:1});
    await wait(dialog);await ev('document.fonts.ready.then(()=>true)');
    assert.equal(await ev('document.documentElement.scrollWidth'),320);
    if(process.env.SM_AUTH_SHOT)fs.writeFileSync(process.env.SM_AUTH_SHOT,Buffer.from((await b.send('Page.captureScreenshot')).data,'base64'));
    await submit('invalid-session-test');await wait(`${dialog}?.innerText.includes('无效')`);
    await ev(`${dialog}.querySelector('button').click()`);await wait(`document.body.innerText.includes('已取消登录')`);
    await ev(`document.querySelector('.shell-empty button').click()`);await wait(dialog);
    if(process.env.STMEM_WEB_TOKEN){
      await submit(process.env.STMEM_WEB_TOKEN);await wait(`document.querySelectorAll('[data-select-memory]').length>1`);
      const id=await ev(`document.querySelector('[data-select-memory][aria-current=false]').dataset.selectMemory`);
      await ev(`document.querySelector('[data-select-memory][aria-current=false]').click()`);
      await wait(`MemoryShell.current()?.id===${JSON.stringify(id)}`);
      await ev('window.beforeRefresh=true');await b.send('Page.reload');
      await wait(`!window.beforeRefresh && window.MemoryShell?.current()?.id===${JSON.stringify(id)}`);
    }
  }finally{b.child.kill()}
});
