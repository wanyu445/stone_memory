'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const context = vm.createContext({});
for (const file of ['mock/prompts.js', 'workflows/prompts.js']) {
  vm.runInContext(readFileSync(join(__dirname, '..', file), 'utf8'), context, {filename:file});
}
const keyFor = (id, task) => `fixture:${id}:${task}`;
function fixture() {
  const data = new Map();
  const store = {
    writes:0,
    getItem(key) { return data.get(key) ?? null; },
    setItem(key, value) { this.writes++; data.set(key, value); },
  };
  function open(memoryId = 'A') {
    const port = context.createSnapshotPromptPort({store, keyFor});
    return context.createPromptWorkflow({memoryId, port});
  }
  return {data, store, open};
}

test('提示词：两库两任务独立，示例和本机来源明确，重开保留原文和默认值', () => {
  const {open, data} = fixture();
  for (const id of ['A','B']) for (const task of ['summary','feature']) {
    const flow = open(id), base = flow.read(task);
    assert.match(base.source, /模拟示例/);
    assert.equal(base.text, base.defaultText);
    assert.equal(flow.validate(task, base.text), '');
    const text = ` ${id}:${task}\n{aiName} {userName} {subjectPronoun} {relationshipTimeline}\n`;
    assert.equal(flow.save(task, text, base.version).ok, true);
    const current = open(id).read(task);
    assert.equal(current.text, text);
    assert.match(current.source, /本机模拟/);
    assert.equal(current.defaultText, base.text);
    assert.ok(data.has(keyFor(id, task)));
  }
  assert.equal(data.size, 4);
  assert.match(open().read('summary').text, /A:summary/);
});

test('提示词：与 CLI 单遍匹配、长度边界一致，无必填变量；非法输入零写', () => {
  const {open, store} = fixture(), flow = open();
  const {version} = flow.read('summary');
  for (const text of ['纯文字', '{"字段":1} {1} {a-b} { 未知 }', '字'.repeat(100000)]) {
    assert.equal(flow.validate('summary', text), '');
  }
  for (const text of [null, {}, 1, '\t \n', '字'.repeat(100001), '{aiName}{unknown_2}', '{{UserName}}', '{constructor}']) {
    assert.match(flow.validate('summary', text), /[一-龥]/);
    assert.equal(flow.save('summary', text, version).ok, false);
  }
  for (const task of ['feelings', '__proto__', ['summary'], undefined]) {
    assert.ok(flow.read(task).error);
    assert.equal(flow.save(task, '正文', version).ok, false);
  }
  assert.equal(open(' ').save('summary', '正文', version).ok, false);
  assert.equal(flow.save('summary', '正文').ok, false);
  assert.equal(store.writes, 0);
});

test('提示词：跨库、跨任务版本与其他实例的旧版本均拒绝，不覆盖新稿', () => {
  const {open, store} = fixture(), a = open();
  const {version} = a.read('summary');
  assert.equal(open('B').save('summary', '乙', version).ok, false);
  assert.equal(a.save('feature', '特征', version).ok, false);
  assert.ok(open().save('summary', '新稿', version).ok);
  assert.match(a.save('summary', '旧稿', version).message, /已更改/);
  assert.equal(store.writes, 1);
  assert.equal(a.read('summary').text, '新稿');
});

test('提示词：损坏、错库、非法模板及读取异常均不写回', () => {
  const {open, data, store} = fixture(), flow = open();
  const {version} = flow.read('summary');
  const row = {id:'A', task:'summary', text:'正文', rev:1};
  for (const raw of ['', '{', 'null', '[]', ...[{id:'B'}, {task:'feature'}, {rev:0}, {text:'{wrong}'}, {extra:1}]
    .map(patch => JSON.stringify({...row, ...patch}))]) {
    data.set(keyFor('A','summary'), raw);
    assert.ok(flow.read('summary').error);
    assert.equal(flow.save('summary', '正文', version).ok, false);
  }
  store.getItem = () => { throw Error(); };
  assert.ok(flow.read('summary').error);
  assert.equal(flow.save('summary', '正文', version).ok, false);
  assert.equal(store.writes, 0);
});

test('提示词：配额拒绝与写后核对失败区分，均不自动重试', () => {
  const {open, data, store} = fixture(), flow = open();
  const {version} = flow.read('feature');
  const write = store.setItem;
  store.setItem = () => { throw Error(); };
  assert.match(flow.save('feature', '正文', version).message, /未保存/);
  assert.equal(data.size, 0);
  store.setItem = function(...args) {
    write.apply(this, args);
    this.getItem = () => { throw Error(); };
  };
  const result = flow.save('feature', '正文', version);
  assert.equal(result.ok, false);
  assert.match(result.message, /未核实/);
  assert.equal(store.writes, 1);
});

test('正式模板：只校验当前任务，断连、冲突及回读失败不重放',async()=>{
 const row={memoryId:'A',task:'feelings',source:'memory',text:'原文',fallbackSource:'legacy-global',fallbackText:'全局',version:'v',defaultText:'默认'};
 for(const mode of ['conflict','unknown','stale','reset']){
  const calls=[];
  const flow=context.createLiveTemplates('A',async(id,task,input)=>{
   assert.equal(task,'feelings');assert.equal(id,'A');
   if(!input){if(mode==='stale')throw Error();return {...row,text:'全局',source:'legacy-global'}}
   calls.push(input.apply);
   if(mode==='conflict')throw Object.assign(Error(),{status:409});
   if(mode==='unknown'&&input.apply)throw Error();
   return {task,memoryId:id,valid:true,applied:input.apply};
  });
  await flow.save('summary','{bad}',row,false);assert.equal(calls.length,0);
  const result=await flow.save('summary','正文',row,mode==='reset');
  assert.deepEqual(calls,mode==='conflict'?[false]:[false,true]);
  if(mode==='reset')assert.equal(result.row.label,'旧全局自定义');else assert.equal(result.locked,true);
 }
});
