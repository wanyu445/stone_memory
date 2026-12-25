// 每次挂载绑定一个记忆体。只保留当天正文，命中仅保留摘录和定位信息。
function createArchiveWorkflow({memory, dates, getDay, readPage, label, publish, size=20}) {
  if (!memory?.id) throw Error('缺少记忆体');
  const days=[...new Set(dates)].sort().reverse();
  const state={mode:'day',active:'',dayRows:[],dayPage:1,focus:-1};
  let job, retryPage, closed=false, target, queue=[], failed=[];
  function reset(){
    queue=[];failed=[];
    Object.assign(state,{keyword:'',hits:[],resultPage:1,resultTotal:0,resultPages:0,done:0,total:0,scanning:false});
  }
  reset();
  function cancel(){job?.abort();job=null;state.scanning=false;}
  function begin(){cancel();job=new AbortController();return job.signal;}
  function emit(phase,scroll=false){
    if(!closed)publish({...state,phase,scroll,remaining:queue.length,failures:failed.length});
  }
  async function read(key,signal){
    const rows=await getDay(memory,key,{signal});
    if(!Array.isArray(rows)||rows.some(r=>typeof r?.text!=='string'||(r.date&&r.date!==key)))throw Error('对话格式异常');
    return rows.map(row=>({...row,kind:'conversations',id:row.id===''?null:row.id}));
  }
  // 老快照无消息编号时，校验原位置、时间、角色和完整正文；不按相近时间猜测。
  function fingerprint(row){
    const value=JSON.stringify([row.time,row.role,row.speaker,row.text]);
    let hash=2166136261;
    for(let i=0;i<value.length;i++)hash=Math.imul(hash^value.charCodeAt(i),16777619);
    return hash;
  }
  function locate(rows,hit){
    if(hit.id!=null){
      const index=rows.findIndex(r=>r.id===hit.id);
      return index>=0&&!rows.some((r,i)=>i!==index&&r.id===hit.id)?index:-1;
    }
    const row=rows[hit.index];
    return row&&row.id==null&&fingerprint(row)===hit.check?hit.index:-1;
  }
  // 正式模式只缓存当前结果页的摘录，打开上下文不覆盖结果页元数据。
  async function loadPage(page,at=null,scroll=false){
    if(closed)return;
    const signal=begin(),results=state.mode==='results';
    const query={kind:'conversations',page};
    if(!results||state.scope!=='all')query.date=state.active;
    if(results){
      query.search=state.keyword;
      if(state.scope==='evidence')query.role='user';
    }else if(at?.hit?.id!=null&&at.hit.id!=='')query.focusId=at.hit.id;
    retryPage=()=>loadPage(page,at,scroll);
    state.dayRows=[];state.focus=-1;
    emit('loading',scroll);
    try{
      const response=await readPage(memory,query,{signal});
      if(signal.aborted)return;
      const {rows,page:current,pageSize,total,totalPages,focusMissing}=response;
      if(!Number.isInteger(current)||current<1||!Number.isInteger(pageSize)||pageSize<1||
        !Number.isInteger(total)||total<0||!Number.isInteger(totalPages)||totalPages<0||
        !Array.isArray(rows)||rows.length>pageSize||rows.some(r=>typeof r?.text!=='string'||
          !/^\d{4}-\d{2}-\d{2}$/.test(r.date)||query.date&&r.date!==query.date||query.role&&r.role!==query.role))throw Error('对话页格式异常');
      if(results){
        const re=pattern();
        Object.assign(state,{hits:rows.map(row=>excerpt(row,row.date,re)),resultPage:current,resultTotal:total,resultPages:totalPages});
        emit('results',scroll);
      }else{
        Object.assign(state,{dayRows:rows,dayPage:current,dayTotal:total,dayPages:totalPages});
        if(!focusMissing&&query.focusId!=null)state.focus=locate(rows,at.hit);
        // 单凭时间不能排除另一页也有同秒消息。
        if(at?.time&&total===rows.length)state.focus=uniqueTime(rows,at.time);
        emit(at&&state.focus<0?'missing':'ready',scroll||!!at);
      }
    }catch{if(!signal.aborted)emit('error',scroll);}
  }
  function uniqueTime(rows,time){
    const matches=rows.filter(r=>r.time===time);
    return matches.length===1?rows.indexOf(matches[0]):-1;
  }
  async function open(key,at=null){
    if(closed||at?.hit&&(at.hit.date!==key||!state.hits.includes(at.hit)))return;
    target=at;
    if(!at?.hit)reset();
    Object.assign(state,{mode:'day',active:key,dayPage:1,dayRows:[],focus:-1});
    if(readPage)return loadPage(1,at);
    const signal=begin();emit('loading');
    let rows;
    try{rows=days.includes(key)?await read(key,signal):[];}
    catch{if(!signal.aborted)emit('error');return;}
    if(signal.aborted)return;
    state.dayRows=rows;
    if(at?.hit)state.focus=locate(rows,at.hit);
    else if(at?.time)state.focus=uniqueTime(rows,at.time);
    state.dayPage=Math.max(1,Math.floor(state.focus/size)+1);
    emit(at&&state.focus<0?'missing':'ready',!!at);
  }
  const pattern=()=>new RegExp(state.keyword.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'iu');
  function excerpt(row,date,re,index){
    const {text,time,id}=row,name=String(label(row)),pos=text.search(re);
    if(!readPage&&(state.scope==='evidence'?(row.role!=='user'||pos<0):(pos<0&&!re.test(name))))return null;
    const left=Math.max(0,pos-30),right=left+state.keyword.length+85;
    return {date,index,id,check:id==null&&!readPage?fingerprint(row):null,name,time,
      excerpt:(left?'…':'')+text.slice(left,right)+(right<text.length?'…':'')};
  }
  async function more(){
    if(readPage||closed||state.mode!=='results'||state.scanning)return;
    const signal=begin();
    if(!queue.length){queue=failed;failed=[];state.done-=queue.length;}
    const batch=queue.slice(0,2),re=pattern();
    state.scanning=true;emit('scanning');
    const result=await Promise.allSettled(batch.map(async key=>{
      const rows=await read(key,signal);
      if(!signal.aborted)return rows.map((row,index)=>excerpt(row,key,re,index)).filter(Boolean);
    }));
    if(signal.aborted)return;
    result.forEach((r,i)=>{
      if(r.status==='fulfilled')state.hits=state.hits.concat(r.value);
      else failed.push(batch[i]);
    });
    state.hits.sort((a,b)=>b.date.localeCompare(a.date)||b.index-a.index);
    queue.splice(0,batch.length);state.done+=batch.length;state.scanning=false;
    emit('results');
  }
  function search(keyword,scope){
    if(closed)return;
    if(!keyword.trim())return open(state.active);
    cancel();reset();
    if(!readPage)queue=days.filter(key=>scope==='all'||key===state.active);
    Object.assign(state,{mode:'results',keyword:keyword.trim(),scope,total:queue.length,dayRows:[]});
    return readPage?loadPage(1):more();
  }
  function evidence(date,keyword){
    if(closed||!keyword.trim())return open(date);
    state.active=date;return search(keyword,'evidence');
  }
  function back(){if(closed||!state.keyword)return;cancel();retryPage=null;state.mode='results';state.dayRows=[];emit('results',true);}
  function turn(page){
    const results=state.mode==='results';
    const max=readPage?(results?state.resultPages:state.dayPages):Math.ceil((results?state.hits:state.dayRows).length/size);
    if(closed||!Number.isInteger(page)||page<1||page>max)return;
    if(readPage)return loadPage(page,null,true);
    state[results?'resultPage':'dayPage']=page;
    emit(results?'results':'ready',true);
  }
  return {open,search,evidence,more,turn,back,retry:()=>readPage?retryPage?.():open(state.active,target),
    pause(){if(state.scanning){cancel();emit('results');}},close(){closed=true;cancel();}};
}
