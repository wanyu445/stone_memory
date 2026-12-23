'use strict';
const {normalizeThreadMessage}=require('../../../src/lib/thread-message');
// Transport blocks stay in the client/model lane. Only visible text is projected
// into the canonical clean conversation, as with SM thread parsing.
function text(content,role='user'){
  const value = normalizeThreadMessage({type:role,timestamp:'1970-01-01T00:00:00Z',message:{content}})?.text||'';
  return role === 'assistant' ? require('../../../src/lib/assistant-reply').extractAssistantReply(value).text : value;
}
function validateContent(row){
  if(typeof row.content==='string')return;
  if(row.role==='assistant'&&row.content==null&&row.tool_calls?.length)return;
  if(!Array.isArray(row.content)||!row.content.length)throw new Error('invalid_message_content');
  for(const part of row.content){
    if(part?.type==='text'&&typeof part.text==='string')continue;
    if(row.role==='user'&&part?.type==='image_url'&&typeof part.image_url?.url==='string'){
      const url=part.image_url.url;
      if(/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/u.test(url))continue;
      try{const parsed=new URL(url);if(['https:','http:'].includes(parsed.protocol)&&!parsed.username&&!parsed.password)continue;}catch{}
      throw new Error('invalid_image_url');
    }
    throw new Error('unsupported_content_block');
  }
}
function validateCalls(calls){
  if(!Array.isArray(calls)||!calls.length)throw new Error('invalid_tool_calls');
  const ids=new Set();
  for(const call of calls){
    if(call?.type!=='function'||typeof call.id!=='string'||!call.id||ids.has(call.id)||typeof call.function?.name!=='string'||!call.function.name||typeof call.function.arguments!=='string')throw new Error('invalid_tool_calls');
    ids.add(call.id);
  }
  return ids;
}
function validate(input){
  if(input.model!=='sm-claude'||!Array.isArray(input.messages)||!input.messages.length||typeof (input.stream??false)!=='boolean')throw new Error('invalid_chat_request');
  if(input.tools!==undefined&&(!Array.isArray(input.tools)||input.tools.some(tool=>tool?.type!=='function'||typeof tool.function?.name!=='string'||!tool.function.name)))throw new Error('invalid_tools');
  let lastUser=-1;const pending=new Set();
  for(const [index,row]of input.messages.entries()){
    if(!row||!['system','user','assistant','tool'].includes(row.role))throw new Error('invalid_message_role');
    validateContent(row);
    if(row.role==='tool'){
      if(!pending.delete(row.tool_call_id)||typeof row.content!=='string')throw new Error('unmatched_tool_result');
    }else{
      if(pending.size)throw new Error('missing_tool_result');
      if(row.tool_calls!=null){
        if(row.role!=='assistant'||!Array.isArray(row.tool_calls))throw new Error('invalid_tool_calls');
        if(row.tool_calls.length)for(const id of validateCalls(row.tool_calls))pending.add(id);
      }
      if(row.role==='user')lastUser=index;
    }
  }
  if(lastUser<0||!['user','tool'].includes(input.messages.at(-1).role)||pending.size)throw new Error('last_message_must_be_user_or_tool');
  if(input.messages.at(-1).role==='user'&&!text(input.messages.at(-1).content).trim()&&!input.messages.at(-1).content?.some?.(part=>part.type==='image_url'))throw new Error('empty_user_message');
  return lastUser;
}
function answer(choice){
  const row=choice?.message;
  if(!row||!['stop','tool_calls'].includes(choice.finish_reason))throw new Error('incomplete_chat_response');
  if(row.tool_calls?.length){
    if(choice.finish_reason!=='tool_calls')throw new Error('incomplete_chat_response');
    validateCalls(row.tool_calls);
    if(row.content!=null&&typeof row.content!=='string')throw new Error('invalid_assistant_content');
    return {role:'assistant',content:row.content??null,tool_calls:row.tool_calls};
  }
  if(choice.finish_reason!=='stop'||typeof row.content!=='string'||!row.content.trim())throw new Error('incomplete_chat_response');
  return {role:'assistant',content:row.content};
}
function cleanRows(messages,lastUser,message,userTimestamp,assistantTimestamp){
  const user=text(messages[lastUser].content);
  const assistant=[...messages.slice(lastUser+1).filter(row=>row.role==='assistant').map(row=>text(row.content,'assistant')),text(message.content,'assistant')].filter(value=>value?.trim()).join('\n\n') || message.content;
  return [...(user.trim()?[{role:'user',content:user,timestamp:userTimestamp}]:[]),{role:'assistant',content:assistant,timestamp:assistantTimestamp}];
}
module.exports={validate,answer,cleanRows,text};
