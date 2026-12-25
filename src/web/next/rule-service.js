// 人格设定和注入预览共享同一套本机覆盖规则。
window.RuleService=(()=>{
  'use strict';
  const ruleKey=id=>MemoryStore.keys(id).rules;
  function withPrefs(r,opts){
    const patch=opts[r.id];return {...r,enabled:patch?.enabled??r.enabled,text:patch?.text??r.text};
  }
  // 组合入口：远端库绝不混入本机补丁；同库共享进行中的写入。
  const route=window.MemoryHTTPRoutes?.rules;
  const sessions=new Map();
  const simulated=!window.MemoryHTTPRoutes;
  function remote(m){return !m.local && !!window.MemoryHTTPRoutes}
  function simulatedPort(m){
    return createSnapshotRulePort({
      store:MemoryStore,
      keyFor:id=>MemoryStore.keys(id).simulatedRules+':'+encodeURIComponent(m.snapshotAt||m.dataUrl||'local'),
      async readBase(id){
        const {rules=[]}=await MemoryAPI.getMemoryData(m);
        const prefs=JSON.parse(MemoryStore.getItem(ruleKey(id))||'{}');
        const drafts=JSON.parse(MemoryStore.getItem(MemoryStore.keys(id).imports)||'[]');
        const extra=drafts.filter(d=>d.type==='rule').map(({id,title,text})=>({id,title,text,enabled:false}));
        return [...rules,...extra].map(r=>withPrefs(r,prefs));
      }
    });
  }
  const unavailable={refresh:async()=>({phase:'readFailed',rows:[],writable:false,message:'规则未接入正式接口。'})};
  function session(m){
    if(!simulated && (!remote(m)||typeof route!=='function'))return unavailable;
    const key=JSON.stringify([m.id,m.snapshotAt,m.dataUrl]);
    if(!sessions.has(key)){
      const port=simulated?simulatedPort(m):createRuleHTTP(route);
      const flow=createRuleWorkflow(m.id,port,id=>MemoryAPI.invalidate(id));
      sessions.set(key,{...flow,simulated});
    }
    return sessions.get(key);
  }
  async function preview(m){
    const result=await session(m).refresh();
    if(result.phase!=='ready')throw Error(result.message||'规则保存中，请稍后重新预览。');
    return result.rows;
  }
  return {remote,session,preview};
})();
