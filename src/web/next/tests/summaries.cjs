'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const context = vm.createContext({});
for (const file of ['mock/summaries.js','workflows/summaries.js']) {
  vm.runInContext(readFileSync(join(__dirname,'..',file),'utf8'), context, {filename:file});
}
const keyFor = id => `fixture:summaries:${id}`;
const refs = [0, 4].map(index => ({date:'2024-02-29', index, fingerprint:`消息${index}`}));
function fixture() {
  const events = Array.from({length:10}, (_,id) => ({kind:'summaries', id, text:`原文${id}`,
    summaryMode:'coarse', coarseSummary:'旧稿', eventAnchor:true, retainAnchor:true,
    retainRange:{startUtc:'旧起点', endUtc:'旧终点'}, covered:true}));
  events.push({kind:'notes', id:0, text:'笔记'}, {kind:'dreams', id:10});
  const data = new Map();
  const store = {
    writes:0,
    getItem(key) { return data.get(key) ?? null; },
    setItem(key,value) { this.writes++; data.set(key,value); },
  };
  function open(memoryId = 'A') {
    const port = context.createSnapshotSummaryPort({store,keyFor});
    return context.createSummaryWorkflow({memoryId,events,port});
  }
  return {open, events, store, data};
}
const submit = (flow, action, ids = ['0'], options = {}) => structuredClone(flow.submit({action, ids, confirmed:true, ...options}));

test('旧原型改文和删除只在底稿完全匹配时作为可恢复本机内容',()=>{
  const e={id:1,kind:'summaries',date:'2026-12-16',text:'原文',summaryMode:'daily'};
  const _base=[...JSON.stringify([e.date,e.text,'daily',null,null,null,null,null])].reduce((n,c)=>(Math.imul(31,n)+c.charCodeAt(0))|0,0);
  const raw=JSON.stringify([['1',{_base,text:'旧稿'}],['2',{_base,deleted:true}]]);
  const rows=context.legacySummaryBase([e,{...e,id:2}],raw);
  assert.equal(rows[0].text,'旧稿');assert.equal(rows[1].summaryMode,'hidden');assert.equal(e.text,'原文');
  assert.equal(context.legacySummaryBase([{...e,text:'新快照'}],raw)[0].text,'新快照');
});

test('浏览、取消和无效提交零写，十条去重后一次落盘，仅存摘要差量', () => {
  const {open, events, store, data} = fixture(), flow = open();
  const ids = events.slice(0,10).map(row => String(row.id));
  assert.deepEqual(flow.rows(), events);
  submit(flow,'hide',ids,{confirmed:false});
  submit(flow,'edit',['0'],{text:'  '});
  submit(flow,'edit',ids,{text:'批量改文'});
  submit(flow,'event');
  submit(flow,'restore',['10']);
  assert.equal(store.writes,0);
  assert.deepEqual(submit(flow,'hide',[...ids,'0']).saved, ids);
  assert.equal(store.writes,1);
  assert.doesNotMatch(data.get(keyFor('A')), /原文|笔记|旧稿/);
  assert.deepEqual(flow.rows().slice(10),events.slice(10));
  assert.deepEqual(open('B').rows(),events);
  assert.equal(open().rows()[9].summaryMode,'hidden');
});

test('旧稿恢复、编辑、隐藏再恢复不改锚点和快照', () => {
  const {open,events} = fixture(), flow = open(), original = structuredClone(events);
  submit(flow,'restore');
  assert.deepEqual(structuredClone(flow.rows()[0]), {...original[0],summaryMode:'daily'});
  const text = ' 手改\n正文 ';
  submit(flow,'edit',['0'],{text});
  submit(flow,'hide');
  submit(flow,'restore');
  assert.deepEqual(structuredClone(open().rows()[0]), {...original[0],text,manualProtected:true,summaryMode:'daily'});
  assert.deepEqual(events,original);
});

test('两窗逐项冲突，部分成功不推进冲突版本，重载后才可写', () => {
  const {open,store} = fixture(), first = open(), second = open();
  submit(first,'edit',['0'],{text:'新稿'});
  const result = submit(second,'hide',['0','1','10']);
  assert.deepEqual(result.saved,['1']);
  assert.deepEqual(result.failed,['0','10']);
  assert.match(result.message,/冲突/);
  assert.equal(second.rows()[0].text,'新稿');
  assert.equal(second.rows()[1].summaryMode,'hidden');
  assert.deepEqual(submit(second,'restore').failed,['0']);
  assert.equal(store.writes,2);
  const fresh = open();
  assert.equal(fresh.rows()[0].text,'新稿');
  assert.equal(fresh.rows()[0].summaryMode,'coarse');
  assert.deepEqual(submit(fresh,'restore').saved,['0']);
});

test('锚点独立，精确保留不连续选择，不存消息内容，不改变覆盖标记', () => {
  const {open,store} = fixture(), flow = open();
  submit(flow,'retain',['0'],{on:true, refs, confirmed:false});
  for (const bad of [[],[null],[{...refs[0],date:'2025-02-29'}],[{...refs[0],index:-1}],
    [{...refs[0],index:0.5}],[{...refs[0],fingerprint:42}]]) {
    assert.deepEqual(submit(flow,'retain',['0'],{on:true,refs:bad}).failed,['0']);
  }
  assert.equal(store.writes,0);
  submit(flow,'retain',['0'],{on:true,refs:refs.map(ref => ({...ref,text:'不应保存'}))});
  submit(flow,'event',['0'],{on:false});
  const row = open().rows()[0];
  assert.equal(row.eventAnchor,false);
  assert.equal(row.retainAnchor,true);
  assert.equal(row.retainRange,null);
  assert.deepEqual(structuredClone(row.retainRefs),refs);
  submit(flow,'event',['0'],{on:true});
  submit(flow,'retain',['0'],{on:false});
  const next = flow.rows()[0];
  assert.equal(next.eventAnchor,true);
  assert.equal(next.retainAnchor,false);
  assert.equal(next.retainRefs.length,0);
  assert.equal(next.covered,true);
});

test('损坏、断读、配额不足均不覆盖原存储', () => {
  const {open,store,data,events} = fixture(), flow = open();
  data.set(keyFor('A'),'{');
  assert.deepEqual(submit(flow,'hide').failed,['0']);
  assert.deepEqual(submit(open(),'hide').failed,['0']);
  assert.equal(data.get(keyFor('A')),'{');
  const b = open('B');
  store.setItem = () => { throw Error('配额不足'); };
  assert.deepEqual(submit(b,'hide').failed,['0']);
  store.getItem = () => { throw Error('断读'); };
  assert.deepEqual(submit(b,'hide').failed,['0']);
  assert.deepEqual(b.rows(),events);
});

test('写后读取失败明确提示，保留已写结果并阻止重放', () => {
  const {open,store} = fixture(), flow = open(), get = store.getItem;
  store.getItem = key => { if (store.writes) throw Error('读取失败'); return get(key); };
  const result = submit(flow,'hide');
  assert.deepEqual(result.saved,['0']);
  assert.match(result.message,/刷新失败/);
  assert.equal(flow.rows()[0].summaryMode,'hidden');
  store.getItem = get;
  assert.deepEqual(submit(flow,'restore').failed,['0']);
  assert.equal(store.writes,1);
  assert.equal(open().rows()[0].summaryMode,'hidden');
});

test('重要度修改保留正文、原状态和人工稿保护，越界输入不写', () => {
  const {open, store} = fixture(), flow = open();
  for (const bad of [0, 6, 1.5, '5', null])
    assert.deepEqual(submit(flow, 'importance', ['0'], {importance:bad}).failed, ['0']);
  assert.equal(store.writes, 0);
  const result = submit(flow, 'importance', ['0'], {importance:5});
  assert.deepEqual(result.saved, ['0']);
  const row = open().rows()[0];
  assert.equal(row.importance, 5);
  assert.equal(row.text, '原文0');
  assert.equal(row.summaryMode, 'coarse');
  assert.equal(row.eventAnchor, true);
  assert.equal(row.manualProtected, true);
  submit(flow, 'edit', ['0'], {text:'同时改文', importance:2});
  const next = open().rows()[0];
  assert.equal(next.text, '同时改文'); assert.equal(next.importance, 2);
  assert.equal(next.summaryMode, 'coarse'); assert.equal(next.manualProtected, true);
});
