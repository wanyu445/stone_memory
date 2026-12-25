// 无正式接口时默认使用快照；地址参数不能切换或劫持数据源。
window.MemoryMockCore=!window.MemoryHTTPRoutes;
const MemoryEntry=window.MemoryHTTPRoutes?.readManifest ? {
  source:'正式服务',storeKey:'sm-web-navigation-v1',start:'#/me/memories',
  automation:m=>createAutomationWorkflow(m?.id,{read:window.MemoryHTTPRoutes.automationRead,write:window.MemoryHTTPRoutes.automationWrite}),
  windows:m=>createWindowWorkflow(m.id,{request:window.MemoryHTTPRoutes.windowRequest,invalidate:MemoryAPI.invalidate}),
  access:signal=>createAccessWorkflow(window.MemoryHTTPRoutes.readAccess)(signal),
  catalog:manifest=>manifest.memories,
  create:(_,open)=>open('create'),
  library:target=>createLibraryWorkflow({
    list:async()=> (await MemoryAPI.listMemories()).memories,
    preview:window.MemoryHTTPRoutes.previewLibrary,
    save:window.MemoryHTTPRoutes.saveLibrary,remove:window.MemoryHTTPRoutes.removeLibrary,
    invalidate:MemoryAPI.invalidate
  },target),
  profile:target=>createProfileWorkflow({
    read:()=>window.MemoryHTTPRoutes.readProfile(target.id),
    save:input=>window.MemoryHTTPRoutes.saveProfile(target.id,input),
    list:async()=>{if(!MemoryAPI.listMemories)throw Error('无法刷新记忆体清单');return (await MemoryAPI.listMemories()).memories},
    invalidate:()=>{MemoryAPI.invalidate(target.id);window.Strata?.invalidate?.()}
  },target)
} : {
  source:'快照模拟',storeKey:MemoryStore.shellKey,
  automation:m=>createAutomationWorkflow(m?.id,{snapshot:true,read:async()=>m?{
    memoryId:m.id,readOnly:true,modules:Object.fromEntries(['archive','miner','compression'].map(key=>[key,!!m.watcherModules?.[key]]))
  }:null}),
  windows:m=>createWindowWorkflow(m.id,{readOnly:true,request:async()=>({memoryId:m.id,primaryBindingId:m.bindings?.find(b=>b.primary)?.id,bindings:m.bindings||[]})}),
  access:signal=>createAccessWorkflow(null)(signal),
  catalog:(manifest,saved)=>[...(Array.isArray(manifest)?manifest:manifest.memories||[]),...(saved.created||[])],
  create:open=>open()
};
function miningPromptSession(m){
  if(m?.id&&!m.local&&window.MemoryHTTPRoutes?.template)return createLiveTemplates(m.id,window.MemoryHTTPRoutes.template);
  if(!window.MemoryMockCore||!m?.id)return null;
  const port=createSnapshotPromptPort({store:MemoryStore,keyFor:(id,task)=>MemoryStore.keys(id).prompts+task});
  return createPromptWorkflow({memoryId:m.id,port});
}
const MemoryExperienceService=(()=>{
  function open(m,events){
    if(!window.MemoryMockCore&&MemoryAPI.revise)return createExperienceWrites(m,MemoryAPI);
    if(!window.MemoryMockCore)return {rows:()=>events,readOnly:true};
    const keyFor=id=>MemoryStore.keys(id).simulatedSummaries+':'+encodeURIComponent(m.snapshotAt||m.dataUrl||'local');
    try{
      const base=legacySummaryBase(events,MemoryStore.getItem(MemoryStore.keys(m.id).feelings));
      const flow=createSummaryWorkflow({memoryId:m.id,events:base,port:createSnapshotSummaryPort({store:MemoryStore,keyFor})});
      if(flow.readable)return flow;
    }catch{}
    return {rows:()=>events,readOnly:true,error:'本机摘要草稿无法读取，当前只显示原始快照。'};
  }
  function picker(m,e){
    if(MemoryAPI.pin)return createMessagePicker(m,e,MemoryAPI.readPage);
    return createRetainPicker({date:e.date,saved:e.retainRefs||[],
      readDay:(date,signal)=>MemoryAPI.getDay(m,date,{signal}),
      async fingerprint(text){
        if(!globalThis.crypto?.subtle)throw Error('校验原文需要安全连接，请使用本机预览。');
        const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
        return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
      }
    });
  }
  function preview(m,data){
    if(!window.MemoryMockCore)return data;
    const flow=open(m,data.events);
    if(flow.error)throw Error(flow.error);
    return {...data,events:flow.rows()};
  }
  return {open,picker,preview};
})();
