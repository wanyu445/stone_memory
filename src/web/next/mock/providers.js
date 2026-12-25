function snapshotProviderPort(){
  const storageKey=MemoryStore.providersKey;
  const roles={minerModel:'生成摘要',compactModel:'记忆整理',chatModel:'网关聊天'};
  function read(raw){
    const list=JSON.parse(raw??'[]'),seen=new Set();
    function valid(item){
      if(!item||typeof item.id!=='string'||!item.id||seen.has(item.id)||typeof item.name!=='string'||!item.name.trim())return false;
      seen.add(item.id);return true;
    }
    if(!Array.isArray(list)||!list.every(p=>valid(p)&&typeof p.baseUrl==='string'&&Array.isArray(p.models)&&p.models.every(valid)))throw Error('invalid providers');
    return list;
  }
  const choices=()=>{
    try{return read(MemoryStore.getItem(storageKey)).flatMap(p=>p.models.map(m=>({id:m.id,label:p.name+' · '+m.name})));}
    catch{return [];}
  };
  function usage(){
    const refs=[];let partial=false;
    for(const key of MemoryStore.settingsKeys()){
      try{
        const row=JSON.parse(MemoryStore.getItem(key));
        if(!row||typeof row!=='object'||Array.isArray(row))throw Error();
        for(const [field,role] of Object.entries(roles))if(row[field])refs.push({key,name:typeof row.name==='string'&&row.name.trim()||'未命名记忆体',role,id:row[field]});
      }catch{partial=true;}
    }
    return {refs,partial};
  }
  let version;
  return {choices,credentials:false,
    async list(){
      version=MemoryStore.getItem(storageKey);
      const {refs,partial}=usage();
      return read(version).map(p=>({...p,protectedCount:partial?1:0,uses:refs.filter(r=>p.models.some(m=>m.id===r.id))
        .map(r=>({memoryId:r.key,label:r.name,role:r.role,modelId:r.id}))}));
    },
    async write(action,input){
      if(MemoryStore.getItem(storageKey)!==version)throw Error('配置已变化，请刷新后重试。');
      const list=read(version),old=list.find(p=>p.id===input.id);
      const {partial,refs}=usage();
      const removed=old?.models.filter(m=>action==='delete'||!input.models.some(x=>x.id===m.id))||[];
      if((removed.length||action==='delete')&&(partial||refs.some(r=>removed.some(m=>m.id===r.id))))throw Error('无法删除正在使用的配置。');
      const item={id:input.id,name:input.name,baseUrl:input.baseUrl,models:input.models};
      const next=action==='delete'?list.filter(p=>p!==old):old?list.map(p=>p===old?item:p):[...list,item];
      MemoryStore.setItem(storageKey,JSON.stringify(next));return {applied:true,id:input.id};
    }
  };
}
