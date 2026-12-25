// 仅静态托管入口可以注入正式配置；URL 参数和浏览器偏好不参与选择。
if (document.querySelector('meta[name="stone-service"]')) {
  // 交给当前入口解析相对路径；DSH 预览代理会处理同源前缀，不能再拼成完整 3080 URL。
  const serviceUrl = path => path.replace(/^\//, '');
  async function send(path, options = {}) {
    const response = await fetch(serviceUrl(path), {...options, cache:'no-store', credentials:'same-origin', mode:'same-origin', redirect:'error'});
    if (!response.ok) {
      const reason = {403:'无权访问', 404:'记录不存在或服务不支持此操作', 409:'状态已变化，请关闭后重新预览', 422:'请核对输入和目标', 503:'服务暂不可用'}[response.status] || '请求失败';
      const code=(path.startsWith('api/profiles')||path.includes('/windows')||path.includes('/strategy')||path.includes('/trim')||path.includes('/gateway/'))?(await response.json().catch(()=>null))?.code:undefined;
      throw Object.assign(Error(`${reason}（${response.status}）`), {status:response.status,code});
    }
    return response.json();
  }
  const session = createSessionWorkflow({askToken:requestAccessToken, port:{
    status:() => send('/api/auth/status'),
    async unlock(token) {
      const result = await send('/api/auth/unlock', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({token})});
      if (result.unlocked !== true) throw Error('未能确认登录结果');
    }
  }});

  const libraryPath = (id, suffix) => `api/libraries/${encodeURIComponent(id)}/${suffix}`;
  const manifestMeta = new Map();

  const dateFormat = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'});

  function stamp(value) {
    if (!value) return {date:'', time:''};
    const text = String(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return {date:text, time:''};
    const date = new Date(text);
    if (Number.isNaN(date.getTime())) return {date:'', time:''};
    const parts = Object.fromEntries(dateFormat.formatToParts(date).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
    return {date:`${parts.year}-${parts.month}-${parts.day}`, time:`${parts.hour}:${parts.minute}`};
  }

  function parseList(value) {
    try { const list = JSON.parse(value || '[]'); return Array.isArray(list) ? list : []; } catch { return []; }
  }

  function numberText(value) {
    const digits = {'零':0,'〇':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
    if (/^\d+$/.test(value)) return Number(value);
    if (value.includes('十')) {
      const [a, _, b] = value.split(/(十)/);
      return (a ? digits[a] ?? 1 : 1) * 10 + (b ? digits[b] ?? 0 : 0);
    }
    return digits[value.replace(/^零+/, '')] ?? 0;
  }

  // 与快照导出采用相同的时间投影，仅用于摘要没有 event_time 时显示内容中的时刻。
  function clock(text) {
    const match = /(凌晨|深夜|夜里|早上|上午|中午|下午|傍晚|晚上)\s*([零〇一二两三四五六七八九十\d]+)[点时](?:([零〇一二两三四五六七八九十\d]+)分?|(半))?/.exec(String(text || '').slice(0, 85));
    if (!match) return '';
    const [, period, hText, mText, half] = match;
    let hour = numberText(hText), minute = half ? 30 : numberText(mText || '');
    if (['下午', '傍晚', '晚上'].includes(period) && hour < 12) hour += 12;
    if (period === '中午' && hour >= 1 && hour <= 3) hour += 12;
    if (['深夜', '夜里'].includes(period) && hour >= 7 && hour < 12) hour += 12;
    if (['凌晨', '深夜', '夜里'].includes(period) && hour === 12) hour = 0;
    return hour >= 0 && hour < 24 && minute >= 0 && minute < 60 ? `${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')}` : '';
  }

  async function mapLimit(items, limit, worker) {
    const result = new Array(items.length);
    let index = 0;
    async function run() {
      while (index < items.length) {
        const current = index++;
        result[current] = await worker(items[current], current);
      }
    }
    await Promise.all(Array.from({length:Math.min(limit, items.length)}, run));
    return result;
  }

  function mapRule(row) {
    return {id:row.name, title:row.name, text:row.content, enabled:row.injected === true};
  }

  function mapFeeling(row) {
    const eventTime = row.event_time ? stamp(row.event_time) : null;
    const time = eventTime?.time || clock(row.content);
    return {
      id:row.id, revision:row.revision, manualProtected:row.source==='manual', kind:'summaries', date:row.source_date || eventTime?.date || '', time,
      importance:row.importance, eventAnchor:false, retainAnchor:false, retainRange:row.retainRange, retainIds:row.retainIds, anchorRevision:row.anchorRevision,
      eventTime:row.event_time || null, summaryMode:row.summary_mode,
      coarseSummary:row.coarse_summary || '', coreTerms:parseList(row.coarse_terms), title:'',
      text:row.content || '', timeBasis:time ? '摘要内容时间' : '仅有摘要日期',
    };
  }

  function mapMessage(row, names) {
    const {date:clockDate, time} = stamp(row.timestamp);
    const date = row.source_date || clockDate;
    return {
      id:row.message_id, seq:row.message_seq, kind:'conversations', date, time, timestamp:row.timestamp, role:row.role,
      title:names[row.role] || '其他', text:row.text || '', timeBasis:'对话记录时间',
    };
  }

  async function reader(id,params,signal){
    const query=new URLSearchParams();
    for(const [key,value] of Object.entries(params))if(value!=null&&value!==false&&value!=='')query.set(key,value===true?'1':String(value));
    const result=await send(libraryPath(id,'reader?'+query),{signal});
    if(result?.memoryId!==id)throw Error('记忆体不匹配');
    if(params.kind==='calendar'||params.kind==='summarySelection')return result;
    if(params.kind==='featureIndex'){
      if(!Array.isArray(result.rows))throw Error('特征索引格式异常');
      return {...result,rows:result.rows.map(row=>({id:row.id,date:row.source_date||'',category:row.category==='habbit'?'habit':row.category,text:row.content||'',importance:row.importance,kind:'features'}))};
    }
    if(!Array.isArray(result.rows)||result.rows.length>20||!Number.isInteger(result.page)||result.page<1||!Number.isInteger(result.total)||result.total<0||!Number.isInteger(result.totalPages))throw Error('分页格式异常');
    const meta=manifestMeta.get(id)||{};
    const names={user:meta.userName||'用户',assistant:meta.aiName||'助手',system:'系统',tool:'工具'};
    const rows=result.rows.map(row=>{
      if(params.date&&row.source_date!==params.date)throw Error('记录日期不匹配');
      if(params.kind==='conversations'||params.kind==='retained')return mapMessage(row,names);
      if(params.kind==='summaries')return {...mapFeeling(row),eventAnchor:!!row.eventAnchor,retainAnchor:!!row.retainAnchor};
      return {id:row.id,date:row.source_date||'',category:row.category==='habbit'?'habit':row.category,text:row.content||'',importance:row.importance,kind:'features'};
    });
    return {...result,rows};
  }

  async function loadNotebooks(id, signal) {
    const status = await send(libraryPath(id, 'notebooks'), {signal});
    if (!Array.isArray(status?.topics)) throw Error('笔记本书架格式异常');
    const notebooks = status.topics.map(topic => ({
      id:topic.id, name:topic.visibility === 'visible' ? topic.name : '已封存笔记本',
      kind:topic.kind, visibility:topic.visibility === 'visible' ? 'visible' : 'sealed',
      isArchived:!!topic.isArchived, isDefault:!!topic.isDefault,
      createdAt:topic.createdAt, updatedAt:topic.updatedAt, count:Number(topic.entryCount) || 0,
      coverPath:topic.coverPath,
    }));
    const topics = status.topics.filter(topic => topic.kind === 'standard');
    const groups = await mapLimit(topics, 4, async topic => {
      const entries = await send(libraryPath(id, `notebooks/topics/${encodeURIComponent(topic.id)}/entries`), {signal});
      if (!Array.isArray(entries)) throw Error('笔记目录格式异常');
      const rows = await mapLimit(entries, 6, async entry => {
        const note = await send(libraryPath(id, `notebooks/entries/${encodeURIComponent(entry.id)}`), {signal});
        const sealed = topic.visibility !== 'visible' || entry.visibility !== 'visible' || note.visibility !== 'visible';
        const createdAt = note.createdAt || entry.createdAt;
        const when = stamp(createdAt);
        const tags = Array.isArray(note.tags) ? note.tags : Array.isArray(entry.tags) ? entry.tags : [];
        return {
          tags:sealed ? [] : tags, id:entry.id, kind:'notes', date:when.date, time:when.time,
          title:sealed ? '已封存笔记' : (note.title || entry.title || '未命名笔记'),
          text:sealed ? '' : (note.body ?? ''), topicId:topic.id,
          topicName:topic.visibility === 'visible' ? topic.name : '已封存笔记本', topicKind:'standard',
          visibility:sealed ? 'sealed' : 'visible', revision:note.revision ?? entry.revision,
          createdAt, updatedAt:note.updatedAt || entry.updatedAt, timeBasis:'笔记写入时间',
        };
      });
      return rows.filter(Boolean);
    });
    const notes = groups.flat().sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.id).localeCompare(String(b.id)));
    return {notebooks, notes};
  }

  async function loadDreams(id, signal) {
    const result = await send(libraryPath(id, 'dreams'), {signal});
    const entries = Array.isArray(result?.entries) ? result.entries : [];
    const rows = await mapLimit(entries, 4, async entry => {
      const detail = await send(libraryPath(id, `dreams?date=${encodeURIComponent(entry.date)}`), {signal});
      const dream = detail?.latest;
      if (!dream?.body) return null;
      return {id:dream.date || entry.date, kind:'dreams', date:dream.date || entry.date, time:'', title:dream.title || entry.title || '梦', text:dream.body, dreamType:dream.dreamType || entry.dreamType};
    });
    return rows.filter(Boolean);
  }

  async function loadMemoryData(id,signal){
    const meta=manifestMeta.get(id)||{};
    const {days,facetCounts,anchorCounts,timezone}=await reader(id,{kind:'calendar'},signal);
    if(!Array.isArray(days)||days.some(d=>!/^\d{4}-\d{2}-\d{2}$/.test(d.date)))throw Error('日期索引异常');
    days.sort((a,b)=>b.date.localeCompare(a.date));
    const counts=Object.fromEntries(['conversations','summaries','features'].map(k=>[k,days.reduce((sum,d)=>sum+d[k],0)]));
    if(facetCounts&&typeof facetCounts==='object')counts.features=Object.values(facetCounts).reduce((sum,n)=>sum+(Number(n)||0),0);
    counts.anchors=anchorCounts?.total||0;
    return {threadId:id,memoryId:id,...meta,timezone,days,facetCounts,anchorCounts,counts,
      events:[],features:[],termDays:{},conversations:days.filter(d=>d.conversations).map(d=>({date:d.date,count:d.conversations}))};
  }

  async function latestActivity(id, signal) {
    const [overview, calendar] = await Promise.all([
      send(libraryPath(id, 'overview'), {signal}),
      send(libraryPath(id, 'conversations?calendarPage=1'), {signal}),
    ]);
    const summaryDate = (overview?.recent || []).reduce((latest, row) => row.sourceDate && row.sourceDate > latest ? row.sourceDate : latest, '');
    const days = Array.isArray(calendar?.calendar?.days) ? calendar.calendar.days : [];
    const latestDay = days.filter(day => Number(day.count) > 0).sort((a, b) => b.date.localeCompare(a.date))[0];
    let chatTime = '';
    if (latestDay) {
      const query = `conversations?date=${encodeURIComponent(latestDay.date)}`;
      const first = await send(libraryPath(id, `${query}&page=1`), {signal});
      const totalPages = Math.max(1, Number(first?.rows?.totalPages) || 1);
      const last = totalPages > 1 ? await send(libraryPath(id, `${query}&page=${totalPages}`), {signal}) : first;
      const rows = last?.rows?.rows || [];
      if (rows.length) chatTime = stamp(rows.at(-1).timestamp).time;
    }
    return {summaryDate, chatDate:latestDay?.date || '', chatTime};
  }

  async function writeLibrary(path,method,body){
    let denied=false;
    try {
      return await session.run(async()=>{
        try{return await send(path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})}
        catch(error){denied=[401,403,405,409,422].includes(error.status);throw error}
      },{write:true});
    }catch(error){if(denied)error.unsubmitted=true;throw error}
  }
  function writeProfile(id,input){
    return session.run(async()=>{
      try{
        return await send(libraryPath(id,'settings'),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
      }catch(error){
        if([400,401,403,405,409,422].includes(error.status))error.unsubmitted=true;
        throw error;
      }
    },{write:true});
  }
  const scopedRequest=(id,path,options={})=>session.run(()=>send(libraryPath(id,path),options),{
    signal:options.signal,write:!['HEAD','GET'].includes(options.method||'GET')
  });
  const routes = {
    dream:scopedRequest,
    notebook:scopedRequest,
    importFile:scopedRequest,
    notebookAsset:(id,topicId,filename)=>serviceUrl(libraryPath(id,`notebooks/assets/${encodeURIComponent(topicId)}/${encodeURIComponent(filename)}`)),
    automationRead:(id,signal)=>session.run(()=>send(id?libraryPath(id,'automation'):'api/automation',{signal}),{signal}),
    automationWrite:(id,change,signal)=>session.run(()=>send(libraryPath(id,'automation'),{
      signal,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(change)
    }),{signal,write:true}),
    async windowRequest(id,phase,input,signal){
      const url=libraryPath(id,'windows')+(phase?'/'+phase:'');
      const options=phase?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),signal}:{signal};
      try{return await session.run(()=>send(url,options),{signal,write:phase==='apply'})}
      catch(error){
        const messages={WINDOW_CAPACITY:'监听已满，请先停用其他窗口。',WINDOW_INPUT:'请检查目标和操作。',WINDOW_NOT_FOUND:'窗口或记忆体不存在。',WINDOW_READ_ONLY:'此窗口仅供查看。',WINDOW_PRIMARY:'请先将另一个窗口设为主窗口。',WINDOW_DISABLED:'请先开启监听。',WINDOW_UNSUPPORTED:'当前窗口不支持此操作。',WINDOW_WATCHER:'请先停止该库的监听进程，再进行重建。',WINDOW_SOURCE:'未能读取窗口来源，请检查窗口是否仍可用。',WINDOW_STALE:'窗口或数据已变化，请刷新后重新预览。',WINDOW_DUPLICATE:'这批历史已导入。',WINDOW_BATCH:'导入批次不属于该窗口或已撤回。',WINDOW_MINED:'这批历史已生成摘要，不能直接撤回。',WINDOW_BUSY:'当前记忆体正忙，请稍后刷新。'};
        throw Object.assign(Error(Object.hasOwn(messages,error.code)?messages[error.code]:'未能读取窗口信息，请检查连接和登录状态。'),{rejected:[401,403,405,409,422].includes(error.status)});
      }
    },
    profileRequest(action,body){
      const path='api/profiles'+(action?'/'+action:'');
      const options=action?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{};
      return session.run(()=>send(path,options),{write:!!action});
    },
    readAccess:signal=>session.run(()=>send('api/web-access',{signal}),{signal}),
    readProfile:(id,{signal}={})=>session.run(()=>send(libraryPath(id,'settings'),{signal}),{signal}),
    saveProfile:(id,input)=>writeProfile(id,input),
    async saveLibrary(input){
      const {library}=await writeLibrary('api/libraries','POST',input);
      if(library?.configured!==!!input.memoryId)throw Error('建库阶段未确认');
      return {id:library.memoryId};
    },
    previewLibrary:id=>session.run(()=>send(`api/memories/${encodeURIComponent(id)}/delete-preview`)),
    async removeLibrary(id,input){
      const result=await writeLibrary(`api/memories/${encodeURIComponent(id)}`,'DELETE',input);
      if(result.applied!==true)throw Error('删除结果未确认');
      return {id:result.memoryId};
    },
    async readManifest({signal} = {}) {
      const {libraries} = await session.run(() => send('/api/libraries', {signal}), {signal});
      if (!Array.isArray(libraries) || libraries.some(row => !row?.memoryId || typeof row.libraryName !== 'string')) throw Error('记忆体清单格式异常');
      manifestMeta.clear();
      const memories = libraries.map(row => {
        const meta = {label:row.libraryName, userName:row.user || '用户', aiName:row.ai || '助手'};
        manifestMeta.set(row.memoryId, meta);
        return {id:row.memoryId, configured:row.configured, layout:row.layout, bound:row.bound, bindingCount:row.bindingCount,
          label:row.libraryName, aiName:row.ai, userName:row.user, userGender:row.userGender, scenario:row.scenario, createdAt:row.createdAt,
          counts:{...row.counts, summaries:row.counts?.feelings}};
      });
      return {memories};
    },
    getMemoryData:(id,{signal}={})=>session.run(()=>loadMemoryData(id,signal),{signal}),
    gatewayConsole(id,op,input,signal){
      if(!['status','create','toggle','rotate','retry'].includes(op))throw Error('未知网关操作');
      const url=`api/developer-adapters/openai-memory-gateway/commands/${op}?memory=${encodeURIComponent(id)}`;
      const write=op!=='status';
      return session.run(async()=>{
        const value=await send(url,write?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)}:{signal});
        if(value?.memoryId!==id)throw Error('网关响应不属于当前记忆体');
        return value;
      },{signal,write});
    },
    delivery(id,op,input,signal){
      if(!['pack','status','preview','apply'].includes(op))throw Error('未知操作');
      const url=`api/memories/${encodeURIComponent(id)}/gateway/${op}`;
      if(op==='apply')return writeLibrary(url,'POST',input);
      const options=op==='status'?{signal}:{signal,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)};
      return session.run(()=>send(url,options),{signal});
    },
    trim(id,input,signal){
      const url=libraryPath(id,'trim');
      if(input.action){const {confirmed,...body}=input;return writeLibrary(url,'POST',confirmed?{...body,confirm:true}:body)}
      return session.run(()=>send(url+'?'+new URLSearchParams(input),{signal}),{signal});
    },
    strategy(id,input,bindingId,signal){
      const url=libraryPath(id,'strategy');
      return input?writeLibrary(url,'POST',input):session.run(()=>send(url+(bindingId?'?bindingId='+encodeURIComponent(bindingId):''),{signal}),{signal});
    },
    schedule(id,input,signal){
      const url=libraryPath(id,'schedule');
      return input?writeLibrary(url,'POST',input):session.run(()=>send(url,{signal}),{signal});
    },
    generate(id,operation,input,signal){
      const url=libraryPath(id,'mining/'+operation);
      if(['status','targeted-jobs','targeted-messages'].includes(operation)){
        const query=new URLSearchParams(input);
        return session.run(()=>send(url+'?'+query,{signal}),{signal});
      }
      if(!['flash-check','start','stop','targeted'].includes(operation))throw Error('未知任务');
      return writeLibrary(url,'POST',input);
    },
    template(id,task,input,signal){
      if(!['feelings','features'].includes(task))throw Error('未知任务');
      const url=libraryPath(id,'mining/templates/'+task);
      if(!input)return session.run(()=>send(url,{signal}),{signal});
      return session.run(()=>send(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),signal}),{signal,write:true});
    },
    pin:(id,input)=>writeLibrary(libraryPath(id,'feelings/pin'),'POST',input),
    revise:(id,items)=>writeLibrary(libraryPath(id,'feelings/revise'),'POST',{items}),
    readPage:(id,params,{signal}={})=>session.run(()=>reader(id,params,signal),{signal}),
    readSection:(id,section,{signal}={})=>session.run(async()=>{
      if(section==='notes')return loadNotebooks(id,signal);
      if(section==='dreams')return {dreams:await loadDreams(id,signal)};
      if(section==='rules')return {rules:(await send(libraryPath(id,'rules'),{signal})).rows.map(mapRule)};
      if(section==='overview'){
        const [books,dreams,rules]=await Promise.all(['notebooks','dreams','rules'].map(path=>send(libraryPath(id,path),{signal})));
        return {notebooks:books.topics.map(t=>({...t,count:t.entryCount,name:t.visibility==='visible'?t.name:'已封存笔记本'})),dreams:dreams.entries||[],rules:rules.rows.map(mapRule)};
      }
      throw Error('未知阅读分区');
    },{signal}),
    async getDay(id,date,{signal}={}){
      // 仅供需要完整单日原文的既有校验流程；阅读器直接读单页。
      const rows=[];
      for(let page=1;;page++){
        const result=await routes.readPage(id,{kind:'conversations',date,page},{signal});
        if(result.page!==page)throw Error('对话已变化');
        rows.push(...result.rows);if(page>=result.totalPages)return rows;
      }
    },
    async getLatestActivity(id, options = {}) {
      return session.run(() => latestActivity(id, options.signal), {signal:options.signal});
    },

    rules: id => libraryPath(id,'rules'),
  };

  window.MemoryHTTPRoutes = routes;
}
