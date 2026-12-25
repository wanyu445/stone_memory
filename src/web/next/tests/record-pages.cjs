const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const create=vm.runInNewContext(source('workflows/record-pages.js')+'\ncreateRecordPageWorkflow',{AbortController});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const result=(page,id)=>({page,pageSize:3,total:7,totalPages:3,rows:[{id}]});

test('正式锚点查询由端口分页和组合筛选；相同条件重绘不重读，服务端回夹页码',async()=>{
  const calls=[],updates=[];
  const flow=create({id:'A'},async(m,p)=>{calls.push({id:m.id,...p});return result(3,'A7')},s=>updates.push(s));
  const intent={category:'anchors',page:4,state:'retain',order:'asc',score:'3',search:'  核心词 ',date:'2026-01-01'};
  assert.equal(flow.load(intent).phase,'loading');flow.load(intent);await tick();
  assert.deepEqual(calls,[{id:'A',kind:'summaries',anchorsOnly:true,page:4,state:'retain',order:'asc',score:'3',search:'核心词',date:'2026-01-01'}]);
  assert.equal(flow.load({...intent,page:3}).rows[0].id,'A7');
  assert.equal(updates[0].total,7);assert.equal(calls.length,1);
});

test('查词切分类、跨库废弃迟到结果；特征不携带经历条件',async()=>{
  const pending=[],updates=[];
  const bind=id=>create({id},(m,p,{signal})=>new Promise(resolve=>pending.push({id:m.id,params:{...p},signal,resolve})),s=>updates.push(s.rows[0].id));
  const a=bind('A'),b=bind('B');
  const intent={category:'features',page:1,search:'工作',facet:'work',state:'hidden',score:'5'};
  a.load({category:'summaries',page:2});await tick();a.load(intent);await tick();
  assert.ok(pending[0].signal.aborted);a.dispose();assert.ok(pending[1].signal.aborted);
  b.load(intent);await tick();assert.equal(pending[2].id,'B');
  assert.deepEqual(pending[2].params,{kind:'features',page:1,search:'工作',facet:'work'});
  for(const req of pending.reverse())req.resolve(result(1,req.id));await tick();assert.deepEqual(updates,['B']);
});

test('同步拒绝、断连、无效结果不是空列表，重试可恢复',async()=>{
  let count=0;const phases=[];
  const flow=create({id:'B'},()=>{
    if(++count===1)throw Error('不可用');if(count===2)return Promise.reject(Error('断连'));
    return count===3?{}:{page:1,pageSize:20,total:0,totalPages:0,rows:[]};
  },s=>phases.push(s.phase));
  for(let i=0;i<4;i++){flow.dispose();flow.load({category:'summaries',page:1});await tick()}
  assert.deepEqual(phases,['error','error','error','ready']);
});

test('正式页不二次切片、不回退初始数据；摘要不再出现多选批量栏',()=>{
  const context=vm.createContext({category:'summaries',query:'',page:2,facet:'',labels:{summaries:'经历',features:'特征'},facets:{},featureHelp:'',count:()=>21,esc:String,trace:()=>'',card:e=>e.text,
    data:{events:Array.from({length:21},(_,i)=>({kind:'summaries',id:i,text:'快照'+i,date:'2026-01-01'})),features:[]},window:{}});
  const run=code=>vm.runInContext(code,context);
  run(['summary-card.js','strata/summary-view.js','strata/experiences.js','strata/features.js'].map(source).join('\n'));
  const local=run('summarySession={};list()');assert.match(local,/快照20/);
  assert.doesNotMatch(local,/data-pick|data-bulk|ex-batch/);
  context.remote={...result(2,'x'),phase:'ready',rows:[{id:'x',text:'正式当前页',date:'2026-01-02'}]};
  const html=run('recordPage=remote;summarySession={readOnly:true};list()');
  assert.match(html,/正式当前页/);assert.doesNotMatch(html,/快照20/);assert.match(html,/7 则/);assert.match(html,/max="3"/);
  assert.match(run('category="features";list()'),/正式当前页/);
});
