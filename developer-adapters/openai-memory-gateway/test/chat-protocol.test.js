'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const p=require('../src/chat-protocol');
const tool={id:'synthetic-call',type:'function',function:{name:'synthetic_lookup',arguments:'{}'}};
const image={type:'image_url',image_url:{url:'data:image/png;base64,aGVsbG8='}};
test('multimodal turns project only visible text, including image-only user turns',()=>{
 const messages=[{role:'user',content:[{type:'text',text:'Synthetic caption'},image]}];
 assert.equal(p.validate({model:'sm-claude',messages}),0);
 assert.deepEqual(p.cleanRows(messages,0,{content:'Synthetic image answer'},'2026-01-01T00:00:00Z','2026-01-01T00:00:01Z').map(row=>row.content),['Synthetic caption','Synthetic image answer']);
 const only=[{role:'user',content:[image]}];p.validate({model:'sm-claude',messages:only});assert.equal(p.cleanRows(only,0,{content:'Synthetic answer'},'u','a').length,1);
});
test('tool round trips preserve assistant prose and exclude tool arguments and results',()=>{
 const messages=[{role:'user',content:'Synthetic question'},{role:'assistant',content:'Synthetic preface',tool_calls:[tool]},{role:'tool',tool_call_id:tool.id,content:'Synthetic private tool output'}];
 assert.equal(p.validate({model:'sm-claude',messages,tools:[{type:'function',function:{name:'synthetic_lookup'}}]}),0);
 assert.equal(p.answer({message:{content:null,tool_calls:[tool]},finish_reason:'tool_calls'}).tool_calls[0].id,tool.id);
 const rows=p.cleanRows(messages,0,{content:'Synthetic final'},'u','a');assert.equal(rows[1].content,'Synthetic preface\n\nSynthetic final');assert.doesNotMatch(JSON.stringify(rows),/private tool|synthetic_lookup/);
});
test('invalid tool chains, file blocks and truncated responses fail closed',()=>{
 const base={model:'sm-claude',messages:[{role:'user',content:'Synthetic question'}]};
 assert.throws(()=>p.validate({...base,messages:[...base.messages,{role:'tool',tool_call_id:'unknown',content:'x'}]}),/unmatched/);
 assert.throws(()=>p.validate({...base,messages:[...base.messages,{role:'assistant',content:null,tool_calls:[tool]},{role:'user',content:'x'}]}),/missing/);
 assert.throws(()=>p.validate({...base,messages:[{role:'user',content:[{type:'file',file:{file_data:'synthetic'}}]}]}),/unsupported/);
 assert.throws(()=>p.answer({message:{content:'partial'},finish_reason:'length'}),/incomplete/);
 assert.throws(()=>p.answer({message:{tool_calls:[tool]},finish_reason:'stop'}),/incomplete/);
 assert.throws(()=>p.validate({...base,stream:'true'}),/invalid_chat/);
});
test('each assistant segment is cleaned before tool-round concatenation; user text remains literal',()=>{
 const messages=[{role:'user',content:'<think>Keep this user example</think>'},
  {role:'assistant',content:'<thinking>private planning</thinking>Visible preface',tool_calls:[tool]},
  {role:'tool',tool_call_id:tool.id,content:'private result'}];
 const rows=p.cleanRows(messages,0,{content:'<details><summary>思考过程</summary>private final</details>Visible reply'},'u','a');
 assert.equal(rows[0].content,messages[0].content);assert.equal(rows[1].content,'Visible preface\n\nVisible reply');assert.doesNotMatch(JSON.stringify(rows),/private planning|private final|private result/);
});
