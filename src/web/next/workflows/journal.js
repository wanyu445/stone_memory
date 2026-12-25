// 每次仅保留当前分区，不让旧日期的响应覆盖新视图。
function createJournalWorkflow({readPage,readSection}){
 let job,key='',state,featureCache;
 const cache=new Map();
 const CACHE_TTL=30000,CACHE_LIMIT=40;
 function stop(){job?.abort();job=null;key='';state=null}
 function clearCache(){cache.clear();featureCache=null}
 async function featureIndex(memory,signal){
   if(featureCache&&featureCache.id===memory.id&&Date.now()-featureCache.at<60000)return featureCache.rows;
   const result=await readPage(memory,{kind:'featureIndex'},{signal});
   if(!Array.isArray(result?.rows))throw Error('特征索引格式异常');
   featureCache={id:memory.id,at:Date.now(),rows:result.rows};return result.rows;
 }
 function load(memory,params,refresh){
   const next=JSON.stringify([memory.id,params]);
   if(next===key)return state;
   const hit=cache.get(next);
   if(hit&&Date.now()-hit.at<CACHE_TTL){job?.abort();job=null;key=next;state={value:hit.value};return state}
   stop();key=next;job=new AbortController();const {signal}=job;
   const {section,date,month,search,page}=params;
   const read=(kind,options,pageNumber=page)=>readPage(memory,{kind,page:pageNumber,...options},{signal});
   async function allPages(kind,options){
     const first=await read(kind,options,1);
     if(first.totalPages<=1)return first;
     const rest=await Promise.all(Array.from({length:first.totalPages-1},(_,i)=>read(kind,options,i+2)));
     return {...first,rows:[...first.rows,...rest.flatMap(page=>page.rows)]};
   }
   async function project(){
     if(section==='daily'){
       const focusId=params.focusId;
       // 无定位需求时摘要与特征并行读取；定位页需要先知道摘要所在页。
       if(!focusId){
         const [events,facts]=await Promise.all([read('summaries',{date}),read('features',{date},page)]);
         return {events:events.rows,features:facts.rows,pages:Math.max(events.totalPages,facts.totalPages),page:Math.max(events.page,facts.page),eventTotal:events.total,factTotal:facts.total};
       }
       const events=await read('summaries',{date,focusId});
       const target=events.page;
       const facts=await read('features',{date},target);
       return {focusMissing:events.focusMissing,events:target<=events.totalPages?events.rows:[],features:target<=facts.totalPages?facts.rows:[],pages:Math.max(events.totalPages,facts.totalPages),page:Math.max(events.page,facts.page),eventTotal:events.total,factTotal:facts.total};
     }
     if(section==='rings'){
       if(search){
         const [result,facts,user]=await Promise.all([read('summaries',{search}),read('features',{search},params.factPage||1),read('conversations',{search,role:'user'},1)]);
         return {events:result.rows,matchedDays:result.matchedDays,total:result.total,pages:result.totalPages,page:result.page,
           evidence:{factPage:facts.page,facts:facts.rows,factsTotal:facts.total,days:user.matchedDays}};
       }
       if(params.digest){
         const [result,facts]=await Promise.all([allPages('summaries',{month}),featureIndex(memory,signal)]);
         return {events:result.rows,features:facts,matchedDays:result.matchedDays,total:result.total,pages:1,page:1};
       }
       const result=await read('summaries',{month});
       return {events:result.rows,matchedDays:result.matchedDays,total:result.total,pages:result.totalPages,page:result.page};
     }
     if(section==='overview'){
       const [recent,info]=await Promise.all([read('summaries',{page:1}),readSection(memory,section,{signal})]);
       return {...info,events:recent.rows};
     }
     return readSection(memory,section,{signal});
   }
   state={loading:true};
   project().then(value=>{if(!signal.aborted){state={value};cache.set(next,{value,at:Date.now()});if(cache.size>CACHE_LIMIT)cache.delete(cache.keys().next().value);refresh(state)}},()=>{if(!signal.aborted){state={error:true};refresh(state)}});
   return state;
 }
 return {stop,load,clearCache};
}
