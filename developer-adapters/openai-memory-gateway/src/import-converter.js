'use strict';
const {hash}=require('./store');
function convert(input){
 if(!input||input.schemaVersion!==1||!Array.isArray(input.messages)||input.messages.length>200)throw new Error('Invalid ingress protocol');
 if(input.cursor!==undefined&&input.cursor!==null&&(typeof input.cursor!=='string'||input.cursor.length>1024))throw new Error('Invalid sync cursor');
 if(typeof input.conversationId!=='string'||!/^[A-Za-z0-9._:-]{1,80}$/u.test(input.conversationId))throw new Error('Invalid conversation ID');
 const seen=new Set(),rows=[],excluded=[];
 for(const row of input.messages){
  if(!row.externalId||typeof row.externalId!=='string'||row.externalId.length>200||seen.has(row.externalId))throw new Error('Invalid or duplicate external ID');seen.add(row.externalId);
  if(row.role==='system'||row.origin==='stone-memory'){excluded.push(row.externalId);continue;}
  if(!['user','assistant'].includes(row.role)||(row.attachments!==undefined&&(!Array.isArray(row.attachments)||row.attachments.length))||(row.toolCalls!==undefined&&(!Array.isArray(row.toolCalls)||row.toolCalls.length)))throw new Error('Only complete text turns are supported');
  if(typeof row.content!=='string'||!row.content.trim()||typeof row.timestamp!=='string'||!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/u.test(row.timestamp)||!Number.isFinite(Date.parse(row.timestamp)))throw new Error('Invalid message fields');
  rows.push({...row,conversationId:input.conversationId,timestamp:new Date(row.timestamp).toISOString()});
 }
 if(rows.length%2)throw new Error('Incomplete conversation pair');
 const turns=[];for(let i=0;i<rows.length;i+=2){if(rows[i].role!=='user'||rows[i+1].role!=='assistant')throw new Error('Invalid conversation order');turns.push({requestId:hash(JSON.stringify([input.conversationId,rows[i].externalId,rows[i+1].externalId])),rows:rows.slice(i,i+2)});}
 return {session:'sync:'+input.conversationId,turns,cursor:input.cursor??null,excluded};
}
module.exports={convert};
