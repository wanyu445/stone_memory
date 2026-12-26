const test=require('node:test'),assert=require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const root=path.resolve(__dirname,'..');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.webmanifest':'application/manifest+json','.png':'image/png','.webp':'image/webp'};
test('PWA：Service Worker 接管应用壳，manifest 与安装条件有效',{timeout:30000},async t=>{
 const server=http.createServer((req,res)=>{
  const pathname=decodeURIComponent(new URL(req.url,'http://local').pathname),relative=pathname==='/'?'index.html':pathname.slice(1);
  const file=path.resolve(root,relative),inside=path.relative(root,file);
  if(inside.startsWith('..')||path.isAbsolute(inside)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return}
  res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});
  fs.createReadStream(file).pipe(res);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'sm-pwa-'));
 const b=require('./chrome-helper.js')(home);
 t.after(async()=>{
  server.close();
  if(b.child.exitCode===null){const done=new Promise(resolve=>b.child.once('exit',resolve));b.child.kill();await done}
  await new Promise(resolve=>setTimeout(resolve,250));
  assert.equal(fs.realpathSync(home),home);assert.ok(path.basename(home).startsWith('sm-pwa-'));
  fs.rmSync(home,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 });
 const wait=async expression=>{for(let i=0;i<180;i++){
  if(await b.eval(expression).catch(()=>false))return;
  await new Promise(resolve=>setTimeout(resolve,60));
 }throw Error(expression+' '+await b.eval('document.body.innerText.slice(0,600)'))};
 await b.open(base+'/');
 await wait(`document.readyState==='complete' && 'serviceWorker' in navigator`);
 const registration=await b.eval(`navigator.serviceWorker.ready.then(item=>({scope:item.scope,state:item.active?.state,script:item.active?.scriptURL}))`);
 await wait(`navigator.serviceWorker.ready.then(item=>item.active?.state==='activated')`);
 assert.equal(registration.scope,base+'/');assert.equal(registration.script,base+'/sw.js');
 await wait(`!!navigator.serviceWorker.controller`);
 const manifest=await b.send('Page.getAppManifest');
 assert.equal(manifest.url,base+'/assets/install/stone-v1.webmanifest');assert.deepEqual(manifest.errors,[]);
 const installability=await b.send('Page.getInstallabilityErrors');
 assert.deepEqual(installability.installabilityErrors,[]);
 // 重新打开后由 Service Worker 接管应用壳。
 await b.send('Page.reload');await wait(`document.readyState==='complete' && !!navigator.serviceWorker.controller && !!window.MemoryShell`);
 // 背景模式和自定义照片都保存在本机，重新打开后恢复。
 await wait(`document.body.dataset.wallpaper==='default'`);
 await b.eval(`document.querySelector('[data-wallpaper-set="dusk"]').click()`);
 await wait(`document.body.dataset.wallpaper==='dusk' && localStorage.getItem('sm-prototype-wallpaper')==='dusk'`);
 const image=fs.readFileSync(path.join(root,'assets/install/stone-192.png')).toString('base64');
 await b.eval(`(()=>{const bytes=Uint8Array.from(atob(${JSON.stringify(image)}),c=>c.charCodeAt(0));const file=new File([bytes],'wall.png',{type:'image/png'});const transfer=new DataTransfer();transfer.items.add(file);const input=document.querySelector('#wp-file');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await wait(`document.body.classList.contains('has-photo') && localStorage.getItem('sm-prototype-wallpaper')==='photo'`);
 const storedPhoto=await b.eval(`localStorage.getItem('sm-prototype-wall-photo')`);
 assert.match(storedPhoto,/^data:image\/jpeg;base64,/);assert.ok(storedPhoto.length<=1200000);
 await b.send('Page.reload');await wait(`document.readyState==='complete' && !!window.MemoryShell && document.body.classList.contains('has-photo')`);
 assert.equal(await b.eval(`document.body.dataset.wallpaper`),'photo');
 assert.match(await b.eval(`document.querySelector('.wall').style.backgroundImage`),/^url\("data:image\/jpeg;base64,/);
 await b.eval(`document.querySelector('[data-wallpaper-set="dusk"]').click()`);
 await wait(`document.body.dataset.wallpaper==='dusk' && !document.body.classList.contains('has-photo')`);
 assert.equal(await b.eval(`localStorage.getItem('sm-prototype-wall-photo')`),null);
 await b.send('Page.reload');await wait(`document.readyState==='complete' && document.body.dataset.wallpaper==='dusk'`);
 assert.equal(await b.eval(`document.body.classList.contains('has-photo')`),false);
});
