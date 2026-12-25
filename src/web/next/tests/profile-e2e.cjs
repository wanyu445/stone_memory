const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),net=require('node:net'),os=require('node:os'),path=require('node:path');
const freePort=()=>new Promise((resolve,reject)=>{const s=net.createServer();s.once('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))})});
// 只在隔离 HOME 和临时正式服务上验证资料页，不读取真实配置。
test('SM-profile 手机端 → HTTP → CLI：正式保存记忆体资料并回读',{skip:!process.env.SM_PROFILE_BACKEND,timeout:60000},async t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'sm-profile-'));
 process.env.HOME=home;delete process.env.STMEM_DB_PATH;
 const root=path.resolve(process.env.SM_PROFILE_BACKEND);
 const nextPort=await freePort();
 const server=await require(root+'/src/web/server').startWebServer({port:0,nextPort});
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));});
 const base='http://127.0.0.1:'+nextPort;
 const b=require('./chrome-helper.js')(home);t.after(()=>b.child.kill());
 const writes=[];
 const record=req=>{if(req.method!=='GET')writes.push(req.method+' '+req.url.split('?')[0])};
 server.prependListener('request',record);
 server.nextServer?.prependListener('request',record);
 const created=await fetch(base+'/api/libraries',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({libraryName:'山间日记',ai:'山风',user:'小禾',scenario:'study'})});
 assert.equal(created.status,201);
 const listed=async()=> (await (await fetch(base+'/api/libraries')).json()).libraries;
 const [createdRow]=await listed();assert.equal(createdRow.scenario,'study');
 const id=createdRow.memoryId;
 await b.open(base+'/');
 const wait=async expr=>{for(let i=0;i<180;i++){
   if(await b.eval(expr))return;
   await new Promise(resolve=>setTimeout(resolve,60));
 }throw Error(expr+' '+await b.eval('document.body.innerText.slice(0,1200)'))};
 await wait(`location.origin===${JSON.stringify(base)} && document.readyState==='complete' && window.MemoryShell?.current()`);
 await b.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,mobile:true,deviceScaleFactor:1});
 await b.eval(`MemoryShell.navigate('home','settings')`);
 await wait(`!!document.querySelector('#memory-properties')`);
 const shot=async name=>{
   await b.eval('document.fonts.ready.then(()=>true)');
   assert.equal(await b.eval('document.documentElement.scrollWidth<=390'),true);
   if(process.env.SM_PROFILE_SHOTS)fs.writeFileSync(path.join(process.env.SM_PROFILE_SHOTS,'profile-'+name+'.png'),Buffer.from((await b.send('Page.captureScreenshot')).data,'base64'));
 };
 await shot('before');
 // 页面应直接显示服务端返回的用户性别，而不是空值。
 assert.equal(await b.eval(`document.querySelector('#memory-properties').elements.userGender.value`),'unspecified');
 await b.eval(`(()=>{const f=document.querySelector('#memory-properties');f.elements.label.value='溪边手记';f.elements.aiName.value='溪风';f.elements.userName.value='阿禾';f.elements.userGender.value='male';f.elements.scenario.value='accompany'})()`);
 await b.eval(`document.querySelector('#memory-properties').requestSubmit()`);
 await wait(`window.MemoryShell.current()?.label==='溪边手记'`);
 const saved=await (await fetch(base+'/api/libraries/'+encodeURIComponent(id)+'/settings')).json();
 assert.equal(saved.libraryName,'溪边手记');assert.equal(saved.ai,'溪风');assert.equal(saved.user,'阿禾');assert.equal(saved.userGender,'male');assert.equal(saved.scenario,'accompany');
 assert.deepEqual(writes,['POST /api/libraries','PATCH /api/libraries/'+id+'/settings']);
 await wait(`document.querySelector('#memory-properties')?.elements.label.value==='溪边手记' && document.querySelector('.pref-home, .profile-form')`);
 await shot('after');
 // 重新打开页面仍显示正式服务里的资料。
 await b.eval(`location.hash='#/me/memories'`);await wait(`!!document.querySelector('[data-select-memory]') && document.body.innerText.includes('溪边手记')`);
 await b.eval(`MemoryShell.navigate('home','settings')`);await wait(`!!document.querySelector('#memory-properties')`);
 assert.equal(await b.eval(`document.querySelector('#memory-properties').elements.userName.value`),'阿禾');
 assert.equal(await b.eval(`document.querySelector('#memory-properties').elements.userGender.value`),'male');
 assert.equal(await b.eval(`document.body.innerText.includes('尚未正式接入保存')`),false);
 await shot('reopen');
});
