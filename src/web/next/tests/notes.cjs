const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const source=['mock/notes.js','workflows/notes.js'].map(p=>fs.readFileSync(require.resolve('../'+p),'utf8')).join('\n');
const {createSnapshotNotePort,createNoteWorkflow,noteSession}=Function('window',source+'\nreturn {createSnapshotNotePort,createNoteWorkflow,noteSession}')({MemoryMockCore:true,MemoryHTTPRoutes:{}});
const n={id:1,revision:3};
const png=new Blob([Buffer.from('89504e470d0a1a0a','hex')],{type:'image/png'});
function fixture(){
  const rows=new Map();
  const store={getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k)};
  const port=createSnapshotNotePort({store,prefix:id=>id+':',decode:async()=>({width:1,height:1,close(){}})});
  const open=(memoryId='A')=>createNoteWorkflow({memoryId,port});
  return {rows,store,port,open};
}
test('正式配置不启用本机笔记',()=>assert.equal(noteSession({id:'A'}),null));
test('图片独立存储；正文配额失败后重试、重开，按库和篇隔离',async()=>{
  const {rows,store,open}=fixture(),editor=open().editor(n);
  const {markdown}=await editor.insert(png,()=>true);
  assert.match(markdown,/sm-image:/);assert.equal(rows.size,1);
  const set=store.setItem;store.setItem=()=>{throw Error('quota')};
  const fields={title:'题',text:markdown};
  assert.match(editor.save(fields).error,/重试/);
  assert.equal(open().preview(n,markdown).length,1);
  store.setItem=set;assert.ok(editor.save(fields).saved);assert.equal(rows.size,2);
  assert.equal(open().current(n).draft.text,markdown);
  assert.equal(open('B').current(n).draft,null);
  assert.equal(open('B').preview(n,markdown).length,0);
  assert.equal(open().preview({id:2},markdown).length,0);
  rows.set([...rows.keys()][0],'data:image/svg+xml;base64,PHN2Zz4=');
  assert.equal(open().preview(n,markdown).length,0);
});
test('签名不符、超限、离开页面及外部地址均不可用',async()=>{
  const {open,rows}=fixture(),flow=open(),editor=flow.editor(n);
  for(const file of [new Blob(['<svg/>'],{type:'image/png'}),{size:2**21+1}])assert.ok((await editor.insert(file,()=>true)).error);
  assert.ok((await editor.insert(png,()=>false)).error);assert.equal(rows.size,0);
  assert.equal(flow.image(n,'https://example.org/test.png'),null);
});
test('两窗同版本冲突，不覆盖，重开读取胜出稿',()=>{
  const {open}=fixture(),a=open(),b=open(),one=a.editor(n),two=b.editor(n);
  const fields={title:'乙',text:'待合并'};
  assert.ok(one.save({title:'甲',text:'先写'}).saved);
  assert.match(two.save(fields).error,/其他窗口/);assert.equal(fields.text,'待合并');
  assert.match(two.save(null).error,/其他窗口/);
  b.reopen(n);assert.equal(b.current(n).draft.text,'先写');
});
test('断连或写后读失败只能核对，不再写',()=>{
  for(const disconnected of [false,true]){
    const {port,open}=fixture(),editor=open().editor(n),{read,write}=port;
    let count=0;
    port.write=(...args)=>{count++;write(...args);port.read=()=>{throw Error()};if(disconnected)throw Error();return 'saved'};
    const fields={title:'核对',text:'正文'};
    assert.ok(editor.save(fields).verify);port.read=read;
    assert.ok(editor.save(fields).saved);assert.equal(count,1);
  }
});
