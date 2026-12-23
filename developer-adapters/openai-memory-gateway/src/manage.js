'use strict';
const crypto=require('node:crypto');
const store=require('./store');
const outboxStore=require('./outbox');
function outbox(ctx){return outboxStore.summary(ctx).turns;}
function run(ctx,{action,payload,apply}){
  const core=(command,input)=>ctx.runCore(['gateway',command,'--memory',ctx.memoryId,...(input===undefined?[]:['--apply'])],input);
  if(action==='status'){
    let models=null;
    try{models=ctx.runCore(['module','gateway-chat-models','status','--memory',ctx.memoryId]);}catch{}
    const turns=outbox(ctx);
    const delivery=core('status'),pending=turns.filter(row=>row.turn.status==='import_pending');
    const pendingTotal=new Set([...(delivery.pendingReceipts||[]),...pending.map(row=>row.turn)].map(row=>JSON.stringify([row.session,row.requestId]))).size;
    return {connection:store.publicState(store.read(ctx)),delivery,models,pendingTotal,pendingDeliveries:pending.length,uncertainCalls:turns.filter(row=>row.turn.status==='calling').length,outbox:{...outboxStore.summary(ctx),turns:undefined}};
  }
  if(action==='preview')return ctx.runCore(['gateway','preview','--memory',ctx.memoryId],payload);
  if(!apply)throw new Error('此操作需要 --apply');
  if(action==='cleanup')return outboxStore.cleanup(ctx,{reserve:payload?.reserve===true,onRelease:turn=>core('release',turn)});
  if(action==='turn-save'){
    return outboxStore.save(ctx,payload.key,payload.turn);
  }
  if(action==='settings')return core('settings',payload);
  if(action==='retry'){
    outboxStore.cleanup(ctx,{onRelease:turn=>core('release',turn)});
    let recovered=0;
    for(const row of outbox(ctx).filter(row=>row.turn.status==='import_pending')){
      row.turn=outboxStore.read(ctx,'turn-'+row.key+'.json');
      core('complete',row.turn);row.turn.status='completed';run(ctx,{action:'turn-save',apply:true,payload:row});recovered++;
    }
    return {...core('retry-pending',{}),recovered};
  }
  return store.mutate(ctx,payload,state=>{
    if(action==='create'){
      if(!['host','proxy'].includes(payload.mode))throw new Error('请选择接入模式');
      const label=String(payload.label||'').trim();
      if(!label||label.length>80)throw new Error('请填写 1–80 字的名称');
      const replayWindowSeconds=payload.replayWindowSeconds??60;
      if(!Number.isInteger(replayWindowSeconds)||replayWindowSeconds<0||replayWindowSeconds>600)throw new Error('Invalid replay window');
      const token=store.key();
      const endpoint={id:crypto.randomUUID(),label,mode:payload.mode,enabled:true,replayWindowSeconds,tokenHash:store.hash(token)};
      state.endpoints.push(endpoint);
      return {token,endpointId:endpoint.id};
    }
    const endpoint=state.endpoints.find(row=>row.id===payload.endpointId);
    if(!endpoint)throw new Error('接入不存在');
    if(action==='toggle'){endpoint.enabled=Boolean(payload.enabled);return {};}
    if(action==='rotate'){const token=store.key();endpoint.tokenHash=store.hash(token);return {token,endpointId:endpoint.id};}
    throw new Error('未知操作');
  });
}
module.exports={run};
