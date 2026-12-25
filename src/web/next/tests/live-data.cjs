const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = file => fs.readFileSync(require.resolve('../' + file), 'utf8');

function boot(fetchImpl, meta = true) {
  const context = {
    document: {querySelector: () => meta ? {} : null, baseURI: 'http://127.0.0.1:8772/'},
    fetch: fetchImpl, structuredClone, Intl, URL, URLSearchParams, Response, AbortController, console,
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(source('workflows/session.js'), context);
  vm.runInContext(source('session-view.js'), context);
  vm.runInContext(source('session-api.js'), context);
  vm.runInContext(source('api.js') + '\nglobalThis.MemoryAPI = MemoryAPI;', context);
  return context;
}

function fixture() {
  const json = value => new Response(JSON.stringify(value), {status:200, headers:{'Content-Type':'application/json'}});
  const messages = [
    {message_id:'m1', timestamp:'2026-04-15T01:30:00.000Z', source_date:'2026-04-15', role:'user', text:'早上好'},
    {message_id:'m2', timestamp:'2026-04-15T01:31:00.000Z', source_date:'2026-04-15', role:'assistant', text:'早上好呀'},
    {message_id:'m3', timestamp:'2026-04-16T01:30:00.000Z', source_date:'2026-04-16', role:'user', text:'第二天'},
  ];
  const feelings = [
    {id:'f1', source_date:'2026-04-15', event_time:null, content:'4月15日，上午九点四十分。开始工作。', summary_mode:'daily', coarse_summary:null, importance:4, coarse_terms:'["工作"]'},
    {id:'f2', source_date:'2026-04-16', event_time:'2026-04-16T01:00:00.000Z', content:'第二条经历', summary_mode:'daily', coarse_summary:'精简', importance:3, coarse_terms:null},
  ];
  const calls = [];
  const fetchImpl = async (path, options = {}) => {
    calls.push(String(path));
    const url = new URL(String(path).replace(/^\//, ''), 'http://127.0.0.1:8772/');
    const p = url.pathname.replace(/^\//, ''), q = url.searchParams;
    if (p === 'api/libraries') return json({libraries:[{memoryId:'m1', libraryName:'测试库', user:'我', ai:'石', scenario:'accompany', counts:{feelings:2}}]});
    if (p === 'api/libraries/m1/reader') {
      const kind=q.get('kind'),memoryId='m1';
      if(kind==='calendar')return json({memoryId,days:feelings.map((f,i)=>({date:f.source_date,conversations:2-i,summaries:1,features:1}))});
      const rows=kind==='conversations'?messages.filter(m=>m.source_date===q.get('date')):kind==='features'?
        feelings.map((f,i)=>({...f,content:i?'特征二':'特征一',category:'work'})):
        feelings.map((f,i)=>({...f,eventAnchor:i===0,retainAnchor:i===1}));
      return json({memoryId,page:1,totalPages:1,pageSize:20,total:rows.length,rows});
    }
    if (p === 'api/libraries/m1/rules') return json({rows:[{name:'instructions', content:'规则正文', injected:true}]});
    if (p === 'api/libraries/m1/notebooks') return json({topicCount:2, entryCount:1, defaultTopicId:'t1', topics:[
      {id:'t1', name:'可见本', kind:'standard', visibility:'visible', isArchived:false, isDefault:true, createdAt:'2026-04-15T00:00:00Z', updatedAt:'2026-04-15T00:00:00Z', entryCount:1},
      {id:'t2', name:'封存本', kind:'standard', visibility:'sealed', isArchived:false, isDefault:false, createdAt:'2026-04-15T00:00:00Z', updatedAt:'2026-04-15T00:00:00Z', entryCount:0},
    ]});
    if (p === 'api/libraries/m1/notebooks/topics/t1/entries') return json([{id:'n1', topicId:'t1', visibility:'visible', title:'笔记', createdAt:'2026-04-15T00:00:00Z', updatedAt:'2026-04-15T00:00:00Z', tags:['a'], revision:2}]);
    if (p === 'api/libraries/m1/notebooks/topics/t2/entries') return json([{id:'n2', topicId:'t2', visibility:'visible', title:'封存中的笔记', createdAt:'2026-04-16T00:00:00Z', updatedAt:'2026-04-16T00:00:00Z', tags:['secret'], revision:1}]);
    if (p === 'api/libraries/m1/notebooks/entries/n1') return json({found:true, id:'n1', topicId:'t1', visibility:'visible', title:'笔记', body:'正文', tags:['a'], revision:2, createdAt:'2026-04-15T00:00:00Z', updatedAt:'2026-04-15T00:00:00Z'});
    if (p === 'api/libraries/m1/notebooks/entries/n2') return json({found:true, id:'n2', topicId:'t2', visibility:'visible', title:'封存中的笔记', body:'不应展示', tags:['secret'], revision:1, createdAt:'2026-04-16T00:00:00Z', updatedAt:'2026-04-16T00:00:00Z'});
    if (p === 'api/libraries/m1/dreams') return q.get('date') ? json({latest:{found:true, date:q.get('date'), dreamType:'beautiful', title:'梦', body:'梦里'}})
      : json({entries:[{date:'2026-04-15', dreamType:'beautiful', title:'梦'}], dreamDates:['2026-04-15']});
    if (p === 'api/libraries/m1/overview') return json({recent:[{sourceDate:'2026-04-16'}], counts:{messages:3, feelings:2}});
    if (p === 'api/libraries/m1/conversations') {
      if (!q.get('date')) return json({mode:'calendar', calendar:{page:1, totalPages:1, month:'2026-04', days:[{date:'2026-04-15', count:2}, {date:'2026-04-16', count:1}]}});
      const day = q.get('date') === '2026-04-15' ? messages.slice(0, 2) : messages.slice(2);
      return json({mode:'date', date:q.get('date'), rows:{page:1, totalPages:1, total:day.length, rows:day}});
    }
    return new Response(JSON.stringify({error:'not found: ' + p}), {status:404});
  };
  return {fetchImpl, calls};
}

test('正式首屏只读日期索引，正文及附属内容按需映射', async () => {
  const {fetchImpl,calls} = fixture();
  const api = boot(fetchImpl).MemoryAPI;
  const manifest = await api.listMemories();
  assert.equal(manifest.memories[0].counts.summaries, 2);
  const data = await api.getMemoryData({id:'m1'});
  assert.deepEqual(calls,['api/libraries','api/libraries/m1/reader?kind=calendar']);
  const m={id:'m1'};
  data.events=(await api.readPage(m,{kind:'summaries'})).rows;
  data.features=(await api.readPage(m,{kind:'features'})).rows;
  for(const key of ['notes','dreams','rules'])Object.assign(data,await api.readSection(m,key));
  assert.ok(!calls.some(c=>c.includes('/export')));
  assert.equal(data.userName, '我');
  assert.equal(data.aiName, '石');
  assert.equal(data.events.length, 2);
  assert.equal(data.events[0].time, '09:40');
  assert.equal(data.events[0].eventAnchor, true);
  assert.equal(data.events[1].retainAnchor, true);
  assert.equal(data.events[1].time, '09:00');
  assert.deepEqual([...data.events[0].coreTerms], ['工作']);
  assert.equal(data.features.length, 2);
  assert.equal(data.features[0].date, '2026-04-15');
  assert.equal(data.features[1].text, '特征二');
  assert.equal(data.rules[0].enabled, true);
  assert.equal(data.notebooks[0].count, 1);
  assert.equal(data.notebooks[1].visibility, 'sealed');
  assert.equal(data.notes[0].title, '笔记');
  assert.equal(data.notes[0].text, '正文');
  assert.equal(data.notes[1].title, '已封存笔记');
  assert.equal(data.notes[1].text, '');
  assert.equal(data.dreams[0].text, '梦里');
  assert.equal(data.dreams[0].title, '梦');
  assert.deepEqual({...data.conversations[0]}, {date:'2026-04-16', count:1});
  assert.equal(data.termDays && Object.keys(data.termDays).length, 0);
});

test('正式适配器按日期读回完整对话并支持最近活动', async () => {
  const {fetchImpl} = fixture();
  const api = boot(fetchImpl).MemoryAPI;
  await api.listMemories();
  const day = await api.getDay({id:'m1'}, '2026-04-15');
  assert.equal(day.length, 2);
  assert.equal(day[0].text, '早上好');
  assert.equal(day[0].title, '我');
  assert.equal(day[0].time, '09:30');
  assert.equal(day[1].title, '石');
  const latest = await api.getLatestActivity({id:'m1'});
  assert.equal(latest.summaryDate, '2026-04-16');
  assert.equal(latest.chatDate, '2026-04-16');
  assert.equal(latest.chatTime, '09:30');
});

test('正式适配器不吞掉服务端错误', async () => {
  const api = boot(async () => new Response(JSON.stringify({error:'服务坏了'}), {status:503})).MemoryAPI;
  await assert.rejects(api.listMemories(), /503/);
  const ok = boot(async path => String(path).replace(/^\//, '') === 'api/libraries' ? new Response(JSON.stringify({libraries:[{memoryId:'m1', libraryName:'库'}]}), {status:200, headers:{'Content-Type':'application/json'}})
    : new Response('{}', {status:503})).MemoryAPI;
  await ok.listMemories();
  await assert.rejects(ok.getMemoryData({id:'m1'}), /503/);
});
