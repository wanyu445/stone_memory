// 只经过会话适配器。档案目录没有正文；按日期补齐，限制并发，轮询复用已核对的不可覆盖记录。
function dreamHttpPort(routes,id,invalidate){
  const call=(path,method,body)=>routes.dream(id,'dreams'+path,method?{method,...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})}:{});
  const check=ok=>{if(!ok)throw Error('梦境响应不匹配')};
  const own=value=>{check(value?.threadId===id);return value};
  const date=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
  function job(value){
    if(value==null)return null;
    own(value);check(date(value.date)&&['accepted','queued','running','completed','failed'].includes(value.status));
    return {day:value.date,phase:value.status,key:value.startedAt};
  }
  async function archive(previous){
    const a=await call('');own(a.coverage);
    check(Array.isArray(a.entries)&&Array.isArray(a.eligibleDates)&&a.eligibleDates.every(date)&&typeof a.enabled==='boolean');
    const cache=new Map(previous.map(r=>[r.date,r])),rows=[];
    let index=0;
    async function worker(){
      while(index<a.entries.length){
        const i=index++,entry=a.entries[i],d=entry.date;check(date(d));
        const prior=cache.get(d);
        if(prior&&prior.dreamType===entry.dreamType&&prior.title===entry.title){rows[i]=prior;continue}
        const result=a.latest?.date===d?a:await call('?date='+d);
        const detail=own(result.latest);
        check(detail.date===d&&detail.dreamType===entry.dreamType&&typeof detail.body==='string'&&detail.body.trim());
        rows[i]={id:d,date:d,title:entry.title,text:detail.body,dreamType:entry.dreamType};
      }
    }
    await Promise.all(Array.from({length:Math.min(4,a.entries.length)},worker));
    return {rows,task:job(a.job),eligible:a.eligibleDates,enabled:a.enabled,missing:a.coverage.missingDates};
  }
  async function preferences(){
    const p=own(await call('/preferences'));
    const types=['beautiful','nightmare','erotic','beautiful_erotic','nightmare_erotic'];
    check(typeof p.nsfwEnabled==='boolean'&&Array.isArray(p.excludedTypes)&&p.excludedTypes.every(t=>types.includes(t))&&types.every(t=>Number.isFinite(p.multipliers?.[t]))&&(!p.oneShot||types.includes(p.oneShot.dreamType)));
    const prompts={},custom={};
    await Promise.all(['common-core',...types.slice(0,p.nsfwEnabled?5:2)].map(async type=>{
      const result=own(await call('/prompt?type='+type));
      check(result.type===type&&typeof result.content==='string'&&typeof result.custom==='boolean');
      prompts[type]=result.content;custom[type]=result.custom;
    }));
    return {revision:p.revision,nsfwEnabled:p.nsfwEnabled,excludedTypes:p.excludedTypes,multipliers:p.multipliers,oneShot:p.oneShot?.dreamType||'',pinVersion:p.oneShot?.token,custom,prompts};
  }
  function policyBody({revision,nsfwEnabled,multipliers,excludedTypes,oneShot}){
    return {revision,nsfwEnabled,multipliers,excludedTypes,oneShot:oneShot||null};
  }
  async function write(key,value){
    if(key==='policy'){
      const result=own(await call('/policy','PUT',policyBody(value)));
      check(result.applied===true);return result;
    }
    if(key==='oneShot')return own(await call('/pin',value?'PUT':'DELETE',value?{dreamType:value}:null));
    if(key==='nsfwEnabled')return own(await call('/nsfw','PUT',{enabled:value}));
    if(key==='excludedTypes')return own(await call('/guard','PUT',{excludedTypes:value}));
    if(key==='multipliers')return own(await call('/multiplier','PUT',{multipliers:value}));
    return own(await (value===null?call('/prompt?type='+encodeURIComponent(key),'DELETE'):call('/prompt','PUT',{type:key,content:value})));
  }
  return {archive,preferences,write,invalidate:()=>invalidate(id),
    async submit(date){const r=await call('/generate','POST',{date,requestId:globalThis.crypto?.randomUUID?.()});check(r.success&&r.job);return job(r.job)},
    preview:draft=>call('/policy-preview','POST',draft.revision?policyBody(draft):{multipliers:draft.multipliers,excludedTypes:draft.excludedTypes}),
    async automatic(){const r=await routes.automationRead(id);check(r.memoryId===id);return r},
    async setAutomatic(enabled){const r=await routes.automationWrite(id,{module:'dream',enabled});check(r.memoryId===id&&r.applied===true);return r}
  };
}
if(typeof module!=='undefined')module.exports=dreamHttpPort;
