// 本机示例只记录开始时间；读取时推导阶段，不运行后台任务，不向快照写入。
function createDreamMock({store,memory,now=Date.now}){
  const keys=store.keys(memory.id),key=keys.simulatedDreams;
  if(!memory.id||!key)throw Error('缺少梦境存储');
  function read(id){
    if(id!==memory.id)throw Error('记忆体不匹配');
    const version=store.getItem(key);
    const value=version===null?{jobs:[]}:JSON.parse(version);
    if(!Array.isArray(value.jobs)||value.jobs.some(j=>!j?.id||!Number.isFinite(j.at)||!j.day))throw Error('示例档案损坏');
    return {value,version};
  }
  function save({value,version}){
    if(store.getItem(key)!==version)throw Error('档案已变化，请重新查询');
    store.setItem(key,JSON.stringify(value));
  }
  function preferences(id){
    const {value}=read(id);
    const prefs=value.prefs??JSON.parse(store.getItem(keys.dream)??'{}');
    if(!prefs||typeof prefs!=='object'||Array.isArray(prefs))throw Error('偏好不可读');
    return {prefs,version:JSON.stringify(prefs)};
  }
  function phase(job){
    const age=now()-job.at;
    return age<750?'accepted':age<1500?'queued':age<3000?'running':'completed';
  }
  return {
    preferences,
    savePreferences(id,version,prefs){
      const record=read(id);
      if(preferences(id).version!==version)throw Error('设置已变化，请重新打开');
      record.value.prefs={...prefs,automaticDream:this.automatic(id)};save(record);
    },
    automatic(id){return !!(read(id).value.auto??preferences(id).prefs.automaticDream??memory.watcherModules?.dream??memory.automaticDream)},
    setAutomatic(id,enabled){
      if(typeof enabled!=='boolean')throw Error('开关值无效');
      const record=read(id);record.value.auto=enabled;save(record);return enabled;
    },
    archive(id){
      return read(id).value.jobs.filter(j=>phase(j)==='completed').map(j=>({id:j.id,date:j.day,title:'示例 · 潮声里的小站',text:'本机模拟示例，未调用模型。\n列车停在海边的小站，检票员把一枚贝壳放进我的掌心。远处响起了潮声。'}));
    },
    latest(id){const job=read(id).value.jobs.at(-1);return job&&{...job,phase:phase(job)}},
    submit(id,day){
      const record=read(id),previous=record.value.jobs.at(-1);
      if(previous&&phase(previous)!=='completed')return {...previous,phase:phase(previous)};
      if(record.value.jobs.some(j=>j.day===day))return {day,phase:'rejected'};
      const job={day,id:`example:${day}`,at:now()};record.value.jobs.push(job);
      try{save(record)}catch{return {day,phase:'rejected'}}
      return {...job,phase:'accepted'};
    }
  };
}
if(typeof module!=='undefined')module.exports=createDreamMock;
if(typeof window!=='undefined')window.MemoryDreams={
  forMemory(memory){
    if(window.MemoryMockCore!==true||window.MemoryHTTPRoutes)throw Error('织梦接口未接入');
    return createDreamWorkflow({memoryId:memory.id,port:createDreamMock({store:MemoryStore,memory})});
  }
};
