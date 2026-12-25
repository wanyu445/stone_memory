const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),http=require('node:http');
const browser=require('./chrome-helper.js'),root=path.resolve(__dirname,'..');
const date='2026-12-15';
const day=['第一条','不要选我','同秒目标'].map(text=>({date,time:'10:00',role:'user',kind:'conversations',timestamp:date+'T10:00:00+08:00',text}));
test('原文预览只选首尾，预览后同秒消息变化则中止',async()=>{
  const make=vm.runInNewContext(fs.readFileSync(root+'/workflows/retain.js','utf8')+'\ncreateRetainPicker');
  let items=structuredClone(day);
  const picker=make({date,readDay:async()=>items,fingerprint:String});
  await picker.load();picker.toggle(2,true);picker.toggle(0,true);
  assert.deepEqual(Array.from(await picker.verify(),r=>r.index),[0,2]);
  items[2].text='另一条';await assert.rejects(picker.verify(),/变化/);
});
test('核心模拟：直接打标、编辑重要度、双锚点、刷新、跨日查找返回',{skip:process.env.CORE_E2E!=='1',timeout:35000},async t=>{
  const home=fs.mkdtempSync(root+'/.core-test-');
  const events=Array.from({length:22},(_,i)=>({id:i+1,date,time:'10:00',text:`测试经历 ${i+1}`,kind:'summaries',importance:3,summaryMode:'daily'}));
  const server=http.createServer((req,res)=>{
    const p=new URL(req.url,'http://localhost').pathname;
    if(p==='/memories.json')return res.end(JSON.stringify({defaultMemoryId:'demo',memories:[{id:'demo',label:'试验库',dataUrl:'base',counts:{}}]}));
    if(p==='/base')return res.end(JSON.stringify({events,features:[{date,text:'同秒目标',category:'work'}],termDays:{同秒目标:{[date]:1}},notes:[{id:'n1',title:'手记',text:'今天的山',topicId:'b1',revision:1}],conversations:[{date,count:3,url:'day'},{date:'2026-12-14',count:1,url:'other'}]}));
    if(p==='/day')return res.end(JSON.stringify(day));
    if(p==='/other')return res.end(JSON.stringify([{...day[0],date:'2026-12-14',text:'昨天'}]));
    if(p==='/'){res.setHeader('content-type','text/html;charset=utf-8');return res.end(fs.readFileSync(root+'/index.html'));}
    if(/^\/(v\/[\w.-]+\.(js|css)|build\.json|assets\/wenkai\/[\w.-]+\.woff2)$/.test(p)&&fs.existsSync(root+p)){
      res.setHeader('content-type',p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':'application/octet-stream');return res.end(fs.readFileSync(root+p));
    }
    res.writeHead(404);res.end();
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const c=browser(home);t.after(async()=>{
    server.close();if(c.child.exitCode===null&&c.child.signalCode===null){const done=new Promise(r=>c.child.once('exit',r));c.child.kill();await done;}
    assert.equal(path.dirname(fs.realpathSync(home)),root);assert.match(path.basename(home),/^\.core-test-[\w-]+$/);fs.rmSync(home,{recursive:true,force:true});
  });
  await c.open(`http://127.0.0.1:${server.address().port}/#/m/demo/visual/summaries`);
  const ev=c.eval,wait=async expr=>{for(let i=0;i<90;i++){
    if(await ev(`Boolean(${expr})`).catch(()=>false))return;await new Promise(r=>setTimeout(r,50));
  }throw Error(expr+' '+await ev('document.body.innerText.slice(0,320)'))};
  const click=s=>ev(`document.querySelector('${s}').click()`);
  const toggle=(op,checked)=>ev(`(()=>{const b=document.querySelector('[data-quick="${op}"]');b.checked=${checked};b.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  const shot=async name=>{
    await ev('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))))');
    await ev(`Promise.allSettled(document.getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished)).then(()=>true)`);
    assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth'),true);
    if(process.env.CORE_SHOT)fs.writeFileSync(root+'/core-'+name+'.png',Buffer.from((await c.send('Page.captureScreenshot')).data,'base64'));
  };
  await wait(`document.querySelector('.ex-row')`);
  await c.send('Emulation.setDeviceMetricsOverride',{width:320,height:720,mobile:true,deviceScaleFactor:1});
  assert.equal(await ev(`!!document.querySelector('[data-pick],[data-bulk],[data-count],.ex-batch')`),false);
  const saved=`Object.keys(localStorage).find(k=>k.startsWith('sm-mock-summaries'))`;
  await ev(`window.first=document.querySelector('.ex-row');window.root=document.querySelector('.st-content')`);
  await toggle('hidden',true);await wait(`document.querySelector('[data-quick="hidden"]').checked&&document.querySelector('.ex-row [data-row-flags]').textContent.includes('已隐藏')`);
  assert.ok(await ev(`window.first===document.querySelector('.ex-row')&&window.root===document.querySelector('.st-content')`));
  assert.equal(await ev(`JSON.parse(localStorage.getItem(${saved})).changes.length`),1);
  await toggle('hidden',false);await wait(`!document.querySelector('[data-quick="hidden"]').checked&&!document.querySelector('.ex-row [data-row-flags]').textContent.includes('已隐藏')`);
  await click('[data-edit]');await ev(`document.querySelector('dialog textarea').value='改后的正文';document.querySelector('dialog [data-edit-importance]').value='5';document.querySelector('dialog [data-save]').click()`);
  await wait(`!document.querySelector('dialog')&&document.querySelector('.ex-row .sm-rank')?.textContent.includes('5')&&document.querySelector('.ex-row [data-summary-text]')?.textContent==='改后的正文'`);
  assert.ok(await ev(`window.first===document.querySelector('.ex-row')`));
  await toggle('event',true);await wait(`document.querySelector('[data-quick="event"]').checked&&!document.querySelector('.ex-row.is-pending')`);
  await toggle('retain',true);await wait(`document.querySelector('[data-index="2"]')`);await click('[data-index="0"]');await click('[data-index="2"]');await click('dialog [data-save]');
  assert.ok(!await ev(`document.querySelector('.ex191-messages').textContent.includes('不要选我')`));await shot('retain');await click('dialog [data-save]');
  await wait(`document.querySelector('[data-quick="retain"]').checked&&!document.querySelector('.ex-row.is-pending')`);
  await ev('window.beforeReload=true');await c.send('Page.reload');await wait(`!window.beforeReload&&document.querySelector('.ex-row')?.textContent.includes('改后的正文')`);
  await shot('summaries');await toggle('event',false);
  await wait(`!document.querySelector('.ex-row.is-pending')`);
  assert.ok(await ev(`document.querySelector('[data-quick="retain"]').checked`));
  await ev(`(()=>{const row=[...document.querySelectorAll('.ex-row')].find(r=>r.querySelector('[data-summary-text]').textContent==='测试经历 3');row.querySelector('[data-quick="hidden"]').click()})()`);
  await wait(`!document.querySelector('.ex-row.is-pending')&&[...document.querySelectorAll('.ex-row')].find(r=>r.querySelector('[data-summary-text]').textContent==='测试经历 3')?.querySelector('[data-quick="hidden"]').checked`);
  await ev(`MemoryShell.navigate('visual','anchors')`);await wait(`document.querySelectorAll('.ex-row').length===1`);
  await ev(`MemoryShell.navigate('workshop','injection')`);await wait(`document.querySelector('.inj-page details')`);
  await ev(`document.querySelector('.inj-page details').open=true`);
  await wait(`document.querySelector('.inj-page pre')?.textContent.includes('改后的正文')`);
  assert.ok(!await ev(`document.querySelector('.inj-page pre').textContent.includes('测试经历 3')`));
  await ev(`MemoryShell.navigate('visual','conversations')`);await wait(`document.querySelector('.ar-find')`);
  await ev(`document.querySelector('.ar-find input').value='同秒目标';document.querySelector('.ar-find').requestSubmit()`);
  await wait(`document.querySelector('[data-ar-hit]')`);await click('[data-ar-hit]');await wait(`document.querySelector('.sm-located')?.textContent.includes('同秒目标')`);
  await click('[data-ar-return]');await wait(`document.querySelector('[data-ar-hit]')`);await shot('search');
  await ev(`MemoryShell.navigate('workshop','mining')`);await wait(`document.querySelector('[data-prompt=summary]')`);
  await ev(`Promise.allSettled(document.getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished)).then(()=>true)`);
  await shot('mining');
  const fill=text=>ev(`(()=>{const t=document.querySelector('.mining-prompt textarea');t.value=${JSON.stringify(text)};t.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await click('[data-prompt=summary]');await fill('{unknown}');
  assert.ok(await ev(`document.querySelector('.mining-prompt [data-save]').disabled`));
  assert.match(await ev(`document.querySelector('#prompt-feedback').textContent`),/unknown/);
  await fill('请为 {userName} 写摘要。');await click('.mining-prompt [data-save]');
  await click('[data-prompt=feature]');assert.notEqual(await ev(`document.querySelector('.mining-prompt textarea').value`),'请为 {userName} 写摘要。');
  await shot('prompt');await fill('测试特征');await click('.mining-prompt [data-save]');
  await ev('window.beforeReload=true');await c.send('Page.reload');await wait(`!window.beforeReload&&document.querySelector('[data-prompt=summary]')`);
  for(const [task,text] of [['summary','请为 {userName} 写摘要。'],['feature','测试特征']]){
    await click(`[data-prompt=${task}]`);assert.equal(await ev(`document.querySelector('.mining-prompt textarea').value`),text);await click('.mining-prompt [data-cancel]');
  }
  await click('[data-prompt=summary]');await fill('别覆盖我的输入');
  await ev(`(()=>{const flow=miningPromptSession(MemoryShell.current());flow.save('summary','另一窗口',flow.read('summary').version)})()`);
  await click('.mining-prompt [data-save]');
  assert.equal(await ev(`document.querySelector('.mining-prompt textarea').value`),'别覆盖我的输入');
  assert.match(await ev(`document.querySelector('#prompt-feedback').textContent`),/已更改/);
  await click('.mining-prompt [data-cancel]');
  await click('[data-shell-action="visual/summaries"]');await wait(`document.querySelector('.ex-row [data-edit]')`);
  const go=async (sub,sel,area='visual')=>{await ev(`MemoryShell.navigate('${area}','${sub}')`);await wait(`document.querySelector('${sel}')`)};
  await go('features','[data-thread]');await click('[data-thread]');await wait(`document.querySelector('[data-evidence]')`);
  await click('[data-evidence] summary');await ev(`document.querySelector('[data-evidence]').scrollIntoView()`);await shot('evidence');
  await click('[data-evidence-day]');await wait(`document.querySelector('.ar-hit')`);
  assert.match(await ev(`document.querySelector('.ar-hit').textContent`),/同秒目标/);
  await click('[data-trail-back]');await wait(`document.querySelector('[data-evidence][open]')`);
  await click('[data-trail-back]');await wait(`document.querySelector('.sm-list-features')`);
  await go('notes','[data-b191=all]');await click('[data-b191=all]');await click('.b191-results .b191-row');await click('[data-b191=edit]');
  await ev(`(()=>{const t=document.querySelector('[data-note-image]'),c=document.createElement('canvas');c.width=130;c.height=60;const g=c.getContext('2d');g.fillStyle='#acc1b3';g.fillRect(0,0,130,60);g.fillStyle='#486758';g.beginPath();g.moveTo(0,60);g.lineTo(70,15);g.lineTo(130,60);g.fill();c.toBlob(b=>{const d=new DataTransfer();d.items.add(new File([b],'山.png',{type:'image/png'}));t.files=d.files;t.dispatchEvent(new Event('change',{bubbles:true}))})})()`);
  await wait(`document.querySelector('[data-note-preview] img')`);await click('.b191 [type=submit]');await wait(`document.querySelector('.b191-md img')?.naturalWidth===130`);await shot('note');
  await go('automatic','[data-module]','workshop');assert.equal(await ev(`document.querySelectorAll('[data-module]:disabled').length`),3);
  await go('dreams','[data-d206=generate]');await click('[data-d206=generate]');await wait(`document.querySelector('[data-d206-status]')?.dataset.phase==='accepted'`);
  await go('overview','.lib-home');await go('dreams','[data-d206-status]');await wait(`document.querySelector('[data-d206-status]')?.dataset.phase==='completed'`);await shot('dream');
});
