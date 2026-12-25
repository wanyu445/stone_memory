const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const src=name=>fs.readFileSync(path.resolve(__dirname,'..',name),'utf8');
const make=vm.runInNewContext(src('workflows/books.js')+'\ncreateBookWorkflow');
const current={id:'n',topicId:'t',revision:1,visibility:'visible',tags:['保留'],title:'旧题',body:'旧文'};
const change={kind:'note',key:'n',topicId:'t',revision:1,change:{title:'新题',body:'新文'}};
const next={notes:[{...current,revision:2,title:'新题',text:'新文'}],notebooks:[]};
function fixture(extra={}){
  const calls=[],pages=[];
  const port={detail:async()=>current,write:async(...args)=>{calls.push(args);return next.notes[0]},read:async()=>next,...extra};
  return {flow:make('A',port,()=>true,page=>pages.push(page)),calls,pages,port};
}
test('正式笔记：保存携带原版本与标签，刷新失败只查询',async()=>{
  const {flow,calls,pages,port}=fixture({read:async()=>{throw Error()}});
  assert.equal((await flow.commit(change)).verify,true);assert.equal(calls[0][3].expectedRevision,1);assert.equal(calls[0][3].tags[0],'保留');
  port.read=async()=>next;assert.equal((await flow.commit(change)).key,'n');assert.equal(calls.length,1);assert.equal(pages[0],next);
});
test('版本冲突和拒绝不会覆盖另一窗口，断连后仅核对',async()=>{
  const {flow,calls,port}=fixture({detail:async()=>({...current,revision:2})});
  assert.match((await flow.commit(change)).error,/已更新/);assert.equal(calls.length,0);
  port.detail=async()=>current;port.write=async()=>{throw {status:409}};
  assert.match((await flow.commit(change)).error,/冲突/);
  let writes=0;port.write=async()=>{writes++;throw Error()};
  assert.equal((await flow.commit(change)).verify,true);assert.equal((await flow.commit(change)).key,'n');assert.equal(writes,1);
});
test('同库防重入，跨库隔离，离页忽略旧结果',async()=>{
  const locks=new Set(),{port,calls}=fixture();let active=true,resolve;
  port.detail=id=>id==='A'?new Promise(r=>resolve=r):current;
  const a=make('A',port,()=>active,assert.fail,locks),b=make('B',port,()=>true,()=>{},locks);
  const wait=a.commit(change);assert.match((await a.commit(change)).error,/进行中/);
  assert.equal((await b.commit(change)).key,'n');active=false;resolve(current);assert.equal((await wait).stale,true);assert.deepEqual(calls.map(c=>c[0]),['B']);
});
test('适配器：独立上传二进制，限制资源路径，封存沿用版本更新',async()=>{
  const factory=vm.runInNewContext(src('strata/book-port.js')+'\nbookPort'),calls=[];
  const port=factory({notebook:(...args)=>{calls.push(args);return {markdown:'![图片](../assets/demo.jpg)'}},notebookAsset:(...args)=>args.join('/')});
  const file={size:80,type:'image/jpeg'},flow=make('A',port,()=>true,()=>{});
  assert.match((await flow.commit({kind:'image',key:'t',file})).markdown,/demo/);assert.equal(calls[0][2].body,file);
  assert.equal(flow.image('t','../assets/demo.jpg'),'A/t/demo.jpg');
  for(const p of ['https://example.com/demo.jpg','../assets/../demo.jpg','../assets/a%2fb.png','../assets/demo.svg'])assert.equal(flow.image('t',p),null);
  await port.write('A','note','n',{visibility:'sealed',expectedRevision:1});assert.equal(calls[1][1],'notebooks/entries/n');assert.equal(calls[1][2].method,'PATCH');
});
test('320px 合成书架：新建、取消、插图后拒绝保留、保存、封存及恢复', {skip:process.env.BOOKS_E2E!=='1',timeout:20000},async t=>{
  const home=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'books-http-')),c=require('./chrome-helper.js')(home);
  t.after(async()=>{if(c.child.exitCode===null&&c.child.signalCode===null){const done=new Promise(r=>c.child.once('exit',r));c.child.kill();await done}assert.match(path.basename(fs.realpathSync(home)),/^books-http-[\w-]+$/);fs.rmSync(home,{recursive:true,force:true})});
  await c.open('about:blank');await c.send('Emulation.setDeviceMetricsOverride',{width:320,height:740,mobile:false,deviceScaleFactor:1});
  const ev=c.eval;
  await ev(`const memory={id:'A'},routeSignal=new AbortController().signal,journalPage={};let bookTarget=null;
    const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
    const MemoryStore={keys:()=>({covers:'fake'}),getItem:()=>null};
    let topic,note,fail=true,yes=true;window.confirm=()=>yes;
    const data={notes:[],notebooks:[]};
    window.MemoryHTTPRoutes={notebook:async(id,path,opt)=>{
      if(!opt)return note;
      if(path.includes('assets'))return {topicId:'t',filename:'image-1234567890.jpg',markdown:'![图](../assets/demo.jpg)'};
      const input=JSON.parse(opt.body);
      if(path.includes('topics'))return topic={id:'t',kind:'standard',updatedAt:'2026-01-01T00:00:00Z',isArchived:false,visibility:'visible',...topic,...input};
      if(fail)throw {status:422};
      return note={id:'n',...input,revision:(note?.revision||0)+1};
    },notebookAsset:()=>{const canvas=document.createElement('canvas');canvas.width=canvas.height=16;canvas.getContext('2d').fillRect(0,0,16,16);return canvas.toDataURL()},readSection:async()=>({notebooks:[{...topic}],notes:note?[{...note,text:note.body,topicKind:'standard'}]:[]})};
    const q=s=>document.querySelector(s),click=op=>q('[data-b191="'+op+'"]').click(),save=()=>q('form').requestSubmit();
    ${src('strata/covers.js')}
    ${src('strata/books.js').replace(/^\/\/ @include (.+)$/gm,(_,name)=>src(name))}
    document.body.id='strata-root';const style=document.createElement('style');style.textContent=${JSON.stringify(src('strata.css'))};document.head.append(style);
    mountBooks(document.body);`);
  await ev(`click('create');q('[name=name]').value='合成册';save()`);
  await ev(`click('settings')`);assert.ok(await ev('document.documentElement.scrollWidth<=320'));
  await ev(`q('[data-design="4"]').click();save()`);
  assert.equal(await ev('topic.coverPath'),'preset:night');
  await ev(`click('write');click('cancel');click('write');q('[name=title]').value='合成篇';q('textarea').value='正文';
    const dt=new DataTransfer();dt.items.add(new File(['test'],'a.jpg',{type:'image/jpeg'}));q('[type=file]').files=dt.files;q('[type=file]').dispatchEvent(new Event('change',{bubbles:true}))`);
  assert.ok(await ev('document.documentElement.scrollWidth<=320'));
  await ev('save()');assert.match(await ev(`q('textarea').value`),/demo.jpg/);assert.match(await ev(`q('[role=status]').textContent`),/未保存/);
  await ev('fail=false;save()');assert.ok(await ev(`!!q('article img')`));
  await ev(`yes=false;click('seal')`);assert.equal(await ev('note.visibility'),'visible');
  await ev(`yes=true;click('seal')`);assert.equal(await ev('note.visibility'),'sealed');assert.equal(await ev(`document.body.innerText.includes('合成篇')`),false);
  await ev(`click('unseal')`);assert.equal(await ev('note.visibility'),'visible');
  await ev(`click('back');click('back');click('all');q('[type=search]').value='正文';q('[type=search]').dispatchEvent(new Event('input',{bubbles:true}));click('read:0');click('back')`);
  assert.equal(await ev(`q('[type=search]').value`),'正文');
  await ev(`click('back');click('book:0');click('seal')`);
  assert.equal(await ev('topic.visibility'),'sealed');assert.ok(await ev(`!q('[type=search]')&&!q('[data-b191=settings]')`));
  await ev(`click('unseal')`);assert.equal(await ev('topic.visibility'),'visible');
  await ev(`mountBooks(document.body);click('book:0');click('settings')`);
  assert.equal(await ev(`q('[data-design="4"]').getAttribute('aria-pressed')`),'true');
  await ev(`(async()=>{
    const input=q('[type=file]'),dt=new DataTransfer(),canvas=document.createElement('canvas');
    dt.items.add(new File([await new Promise(resolve=>canvas.toBlob(resolve))],'cover.png',{type:'image/png'}));
    input.files=dt.files;await input.onchange();
    await q('form').onsubmit(new Event('submit'));
  })()`);
  assert.equal(await ev(`topic.coverPath`),'asset:image-1234567890.jpg');
  assert.equal(await ev(`topic.expectedUpdatedAt`),'2026-01-01T00:00:00Z');
  await ev(`mountBooks(document.body);click('book:0')`);
  assert.ok(await ev(`q('.lib-cover img').decode().then(()=>true)`));
});
