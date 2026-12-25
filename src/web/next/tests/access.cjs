const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const access=require('node:vm').runInNewContext(fs.readFileSync(require.resolve('../workflows/access.js'),'utf8')+';createAccessWorkflow');
test('访问状态区分未开启、无地址、无认证、失败；不展示不可信地址',async()=>{
 const state=async data=>(await access(async()=>data)()).state;
 assert.equal(await state({enabled:false}),'disabled');
 assert.equal(await state({enabled:true,authenticationEnabled:false}),'insecure');
 const base={enabled:true,authenticationEnabled:true,port:4187};
 assert.equal(await state({...base,urls:[]}),'empty');
 assert.equal((await access(async()=>{throw Error()})()).state,'failed');
 const urls=['http://192.168.1.4:4187','http://127.0.0.1:4187','javascript:alert(1)','http://192.168.1.4:4187/?key=1','http://192.168.1.4:1234'];
 assert.deepEqual([...(await access(async()=>({...base,urls}))()).addresses],[urls[0]]);
});
for(const base of ['http://127.0.0.1:8772/','http://127.0.0.1:3080/preview/8772/'])test('安装清单与访问页 '+base,{skip:!process.env.SM02_E2E},async t=>{
 const b=require('./chrome-helper.js')(fs.mkdtempSync('/tmp/sm02-'));t.after(()=>b.child.kill());
 await b.open('about:blank');await b.send('Page.enable');
 await b.send('Page.addScriptToEvaluateOnNewDocument',{source:`const originalFetch=window.fetch;window.fetch=async (url,opts)=>{
 if(String(url).includes('api/libraries'))return Response.json({libraries:[]});
 if(String(url).includes('api/web-access'))return Response.json({enabled:true,port:4187,authenticationEnabled:true,urls:['http://192.168.1.4:4187']});
 return originalFetch(url,opts)}`});
 await b.send('Page.navigate',{url:base+'#/me/devices'});
 for(let i=0;i<80&&!await b.eval('!!document.querySelector("[data-lan] .access-address")');i++)await new Promise(r=>setTimeout(r,60));
 assert.equal(await b.eval('document.querySelector("[data-current-entry]")?.textContent'),base);
 assert.match(await b.eval('document.body.innerText'),/192.168.1.4:4187/);
 const m=await b.send('Page.getAppManifest');assert.ok(m.data);assert.deepEqual(m.errors.filter(e=>e.critical),[]);
 const manifest=JSON.parse(m.data);for(const key of ['scope','start_url'])assert.equal(new URL(manifest[key],m.url).href,base);
 for(const icon of manifest.icons){const url=new URL(icon.src,m.url);assert.ok(url.href.startsWith(base));const r=await fetch(url);assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/png')}
 await b.eval('document.fonts.ready.then(()=>true)');
 if(process.env.SM02_SHOTS)fs.writeFileSync('/tmp/sm02-'+new URL(base).port+'.png',Buffer.from((await b.send('Page.captureScreenshot')).data,'base64'));
 await b.send('Emulation.setDeviceMetricsOverride',{width:320,height:650,mobile:true,deviceScaleFactor:1});
 assert.equal(await b.eval('document.documentElement.scrollWidth'),320);
 await b.eval(`window.askCount=0;dispatchEvent(Object.assign(new Event('beforeinstallprompt',{cancelable:true}),{prompt:async()=>window.askCount++,userChoice:Promise.resolve({outcome:'dismissed'})}));document.querySelector('[data-install] button').click()`);
 assert.equal(await b.eval('window.askCount'),1);
});
