/* Read-only journal prototype: source dates are never replaced by mining timestamps. */
window.Strata = (() => {
  'use strict';
  let data, loading, root, selected, month, tab='daily', category=null, query='', page=1, conversationDate=null, archivePaused=false;
  let calMode='week', facet='', focusTime='', term='';
  let memory=null, memoryKey=null, generation=0, dataController=null;
  const boundRoots=new WeakSet();
  const shell=()=>window.MemoryShell;
  let routeSignal;
// @include strata/data.js
  function stopConversations(){disposeArchive();}
  // 仅向外壳发起导航；挂载时再按实际路由更新视图。
  function navigate(sub,date=selected){return MemoryShell.navigate('visual',sub,{date});}
  function quietNavigate(sub,date){return MemoryShell.silent(()=>navigate(sub,date));}
  function conversationLabel(entry){
    const roles=data?.roleLabels||data?.roles||{};
    const role=entry.role;
    if(role&&typeof roles[role]==='string')return roles[role];
    if(role==='user')return data.userName||data.user||entry.speaker||entry.title||'用户';
    if(role==='assistant')return data.aiName||data.ai||entry.speaker||entry.title||data.label||'助手';
    return entry.speaker||entry.title||role||'';
  }
  const labels={conversations:'全部对话',summaries:'经历',features:'特征',anchors:'锚点',rules:'人格设定',notes:'笔记',dreams:'梦'};
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const facets={relation:'关系与称呼',preference:'喜好与观点',habit:'日常习惯',eat:'饮食口味',sleep:'睡眠作息',body:'身体健康',work:'工作与学习',location:'生活足迹',misc:'其他'};
  const anchored=e=>[e.eventAnchor?'事件锚点':'',e.retainAnchor?'原文锚点':''].filter(Boolean).join(' · ');
  const preview=e=>e.kind==='summaries'?e.text.replace(/^\s*\d{1,2}\s*月\s*\d{1,2}\s*日[，,、 ]*(?:(?:凌晨|早上|清晨|上午|中午|下午|傍晚|晚上|深夜)?[零〇一二两三四五六七八九十百\d]+(?:点|时|:|：)[零〇一二两三四五六七八九十半刻\d]*分?[。 ，,、]*)?/, '')||e.text:e.text;
  const trace=(date,time='')=>data.conversations.some(d=>d.date===date)?`<button class="sm-link" data-source="${date}" data-at="${esc(time)}">${time?'回到当时':'查看当天对话'} ›</button>`:'';
  function card(e){
    const feature=e.kind==='features', chat=e.kind==='conversations', summary=e.kind==='summaries';
    if(!feature&&!chat&&!summary)return `<article class="st-card sm-reading sm-sheet st-card--${esc(e.kind)}">${e.title?`<h3>${esc(e.title)}</h3>`:''}<div class="sm-body">${esc(e.text)}</div></article>`;
    const terms=feature?createEvidenceWorkflow(data).terms(e,data.topics):[];
    const stamp=tab==='daily'?'':[e.date||'日期未记录',e.time].filter(Boolean).join(' · ');
    const meta=chat?`<strong>${esc(conversationLabel(e))}</strong> ${esc(e.time)}`:esc([feature?facets[e.category]:'',stamp,anchored(e)].filter(Boolean).join(' · '));
    const rank=!chat&&e.importance!=null?`<span class="sm-rank" data-score="${esc(e.importance)}" title="importance">重要度 ${esc(e.importance)}</span>`:'';
    const text=e.text||'', long=chat&&(text.length>650||text.split('\n').length>22)&&!query;
    const actions=chat?'':(feature&&data.days?'<button data-feature-word>查看脉络</button>':feature&&!terms.length?'<small>没有可追溯的索引词</small>':'')+terms.map(t=>`<button data-thread="${esc(t)}">${esc(t)} · 脉络</button>`).join('')+(summary&&tab==='rings'?`<button data-day="${e.date}" data-feeling="${esc(e.id)}">当天经历</button>`:'')+(feature&&e.date?`<button data-day="${e.date}">当天经历</button>`:'')+trace(e.date,e.time);
    return `<article class="st-card sm-reading ${summary?'sm-sheet':''} st-card--${e.kind}" data-speaker="${esc(e.role)}" ${summary?`data-feeling-id="${esc(e.id)}"`:""}><header>${meta}${rank}</header><div class="sm-body${long?' sm-fold':''}">${esc(text)}</div>${long?`<button class="sm-link" data-unfold aria-expanded="false">展开长消息 · ${text.length.toLocaleString()} 字</button>`:''}${actions?`<footer>${actions}</footer>`:''}</article>`;
  }
// @include strata/scratch.js
// @include strata/evidence.js
// @include strata/rings.js
// @include strata/daily.js
// @include strata/overview.js
// @include strata/covers.js
// @include strata/experiences.js
// @include strata/archive.js
// @include strata/books.js
// @include strata/imports.js
// @include strata/dreams.js
// @include strata/rules.js
// @include strata/features.js
  let journal,journalPage,paused=false,dailySerial=0;
  function dailyParams(){
    return {section:'daily',date:selected,month,search:term,page,factPage,focusId:dayFocus?.date===selected?dayFocus.id:undefined,digest:false};
  }
  function commitJournalValue(value){
    journalPage=value;
    if(value.evidence)factPage=value.evidence.factPage;
    Object.assign(data,{events:[],features:[]},value);
    if(value.page)page=value.page;
    data.anchors=data.events.filter(e=>e.eventAnchor||e.retainAnchor);
  }
  function replaceJournalDom(){
    const host=root.querySelector('.st-journal');if(!host)return false;
    const template=document.createElement('template');template.innerHTML=journalView();
    const next=template.content.querySelector('.st-journal');if(!next)return false;
    host.replaceWith(next);return true;
  }
  function replaceCalendarDom(previousMonth){
    const current=root.querySelector('.st-calendar');
    if(current&&previousMonth===month&&current.querySelector(`[data-date="${selected}"]`)){
      for(const btn of current.querySelectorAll('[data-date]')){
        const on=btn.dataset.date===selected;
        btn.classList.toggle('is-selected',on);btn.setAttribute('aria-pressed',String(on));
      }
      const template=document.createElement('template');template.innerHTML=calendar();
      const nextFoot=template.content.querySelector('.st-calendar-foot'),foot=current.querySelector('.st-calendar-foot');
      if(nextFoot&&foot)foot.replaceWith(nextFoot);
      return;
    }
    const template=document.createElement('template');template.innerHTML=calendar();
    const next=template.content.querySelector('.st-calendar');
    if(current&&next)current.replaceWith(next);
    else if(next)root.querySelector('.st-content')?.prepend(next);
    bindCalendar();
  }
  function focusDailyRecord(){
    if(tab==='daily'&&dayFocus?.date===selected&&journalPage){
      const target=[...root.querySelectorAll('[data-feeling-id]')].find(n=>n.dataset.feelingId===dayFocus.id);
      if(target){target.classList.add('sm-located');requestAnimationFrame(()=>target.scrollIntoView({block:'center'}))}
      else if(journalPage.focusMissing)shell().toast('原经历已变化，当前显示当天记录');
    }
  }
  function refreshDailyView(previousMonth,updateCalendar=true){
    if(tab!=='daily'||category||!journal||!root.querySelector('.st-journal')){render();return}
    if(updateCalendar)replaceCalendarDom(previousMonth);
    const serial=++dailySerial,requestedDate=selected;
    const host=root.querySelector('.st-journal');
    if(host)host.innerHTML='<p class="st-empty" role="status">正在读取…</p>';
    const state=journal.load(memory,dailyParams(),result=>{
      if(serial!==dailySerial||selected!==requestedDate)return;
      if(result?.error){const node=root.querySelector('.st-journal');if(node)node.innerHTML='<p class="st-empty" role="alert">读取失败。<button type="button" data-journal-retry>重试</button></p>';return}
      if(!result?.value)return;
      commitJournalValue(result.value);replaceJournalDom();focusDailyRecord();
    });
    if(state?.value){commitJournalValue(state.value);replaceJournalDom();focusDailyRecord()}
    else if(state?.error){const node=root.querySelector('.st-journal');if(node)node.innerHTML='<p class="st-empty" role="alert">读取失败。<button type="button" data-journal-retry>重试</button></p>'}
  }
  const datesOf=()=>data.days?data.days.map(d=>d.date):data.events.map(e=>e.date);
  const latestDate=()=>datesOf().filter(validDate).sort().at(-1)||today();
  function render(){
    const active=document.activeElement;
    const caret=active&&['sm-term','st-search'].includes(active.id)&&root.contains(active)?{id:active.id,start:active.selectionStart,end:active.selectionEnd}:null;
    syncRecordPage(MemoryAPI.readPage);
    const section=category||tab;
    if(data.days&&['daily','rings','overview','notes','rules','dreams'].includes(section)&&!(section==='dreams'&&window.MemoryHTTPRoutes?.dream&&!memory.local)){
      journal??=createJournalWorkflow(MemoryAPI);
      const result=journal.load(memory,{section,date:selected,month,search:term,page,factPage,focusId:section==='daily'&&dayFocus?.date===selected?dayFocus.id:undefined,digest:section==='rings'&&!term&&ringMode==='digest'},render);
      if(!result.value){
        // 星轨搜索输入中保留当前画面，避免每次按键都丢失焦点。
        if(!result.error&&tab==='rings'&&!category&&root.querySelector('#sm-term')&&pendingTrail){return}
        if(!result.error&&tab==='rings'&&!category&&root.querySelector('#sm-term')){root.setAttribute('aria-busy','true');return}
        root.innerHTML=result.error?'<p class="st-empty">读取失败。<button data-journal-retry>重试</button></p>':'<p class="st-empty" role="status">正在读取…</p>';
        return;
      }
      root.removeAttribute('aria-busy');
      journalPage=result.value;
      if(journalPage.evidence)factPage=journalPage.evidence.factPage;
      Object.assign(data,{events:[],features:[]},journalPage);
      if(journalPage?.page)page=journalPage.page;
      data.anchors=data.events.filter(e=>e.eventAnchor||e.retainAnchor);
    }else{journal?.stop();journalPage=null}

    if(tab==='overview')data.notebooks?.forEach(bookPrefs);
    root.innerHTML=`${shell()?'':`<header class="st-heading"><h1>岩层</h1><span class="st-identity">${esc(data.label)}</span></header>`}<div class="st-tabs" role="tablist" aria-label="岩层视图"><button type="button" role="tab" aria-selected="${tab==='daily'}" data-tab="daily">日常</button><button role="tab" aria-selected="${tab==='rings'}" data-tab="rings">星轨</button><button type="button" role="tab" aria-selected="${tab==='overview'}" data-tab="overview">记忆</button></div><div class="st-content">${tab==='daily'?daily():tab==='rings'?ringView():category?list():overview()}</div>`;
    if(tab!=='rings')lastSky='';
    if(tab==='daily')bindCalendar();
    if(tab==='overview'&&!category)bindLibrary();
    if(category==='conversations'){mountArchive(root.querySelector('.sm-reader'),conversationDate,focusTime);focusTime='';archivePaused=false;}
    if(category==='dreams')mountDreams(root.querySelector('.dream-host'));
    if(category==='notes')mountBooks(root.querySelector('.sm-reader'));
    if(category==='summaries'||category==='anchors')attachExperiences(root.querySelector('.ex-list'));
    if(tab==='rings')mountRings(root.querySelector('#sm-stone'),{events:data.events.filter(e=>e.kind==='summaries'),days:data.days,matchedDays:journalPage?.matchedDays},month,m=>{page=1;moveDate(m+'-01')},showDay,term);
    trailButton();
    if(tab==='daily'&&dayFocus?.date===selected&&journalPage){
      const target=[...root.querySelectorAll('[data-feeling-id]')].find(n=>n.dataset.feelingId===dayFocus.id);
      if(target){target.classList.add('sm-located');requestAnimationFrame(()=>target.scrollIntoView({block:'center'}))}
      else if(journalPage.focusMissing)shell().toast('原经历已变化，当前显示当天记录');
    }
    mountImports();
    if(caret){const input=root.querySelector('#'+caret.id);if(input&&document.activeElement===document.body){input.focus({preventScroll:true});try{input.setSelectionRange(caret.start,caret.end)}catch{}}}
    if(pendingTrail){const saved=pendingTrail;pendingTrail=null;restoreTrail(saved)}
  }
  function loadConversations(date){
    stopConversations();archivePaused=false;conversationDate=date||null;
    if(date){selected=date;month=date.slice(0,7);}
    render();
  }
  let nextFilter='';
  function applyRoute(route){
    if(!route||route.page&&route.page!=='visual')return;
    if(!data)return;
    const sub=Object.hasOwn(labels,route.sub)?route.sub:['overview','rings'].includes(route.sub)?route.sub:'daily';
    if(sub!=='daily'||route.date!==dayFocus?.date)dayFocus=null;
    const nextTab=sub==='rings'?'rings':sub==='daily'?'daily':'overview',nextCategory=Object.hasOwn(labels,sub)?sub:null;
    const nextSelected=validDate(route.date)?route.date:selected;
    const nextConversation=nextCategory==='conversations'
      ?(validDate(route.date)?route.date:data.conversations[0]?.date||null):null;
    const changed=tab!==nextTab||category!==nextCategory||selected!==nextSelected;
    const reload=nextCategory==='conversations'&&(category!=='conversations'||conversationDate!==nextConversation||archivePaused);
    const previousMonth=month;
    const dailyDateOnly=tab==='daily'&&category===null&&nextTab==='daily'&&nextCategory===null&&selected!==nextSelected&&!!root.querySelector('.st-journal');
    if(changed){if(tab!==nextTab||category!==nextCategory){stopConversations();resetFilters();filters.state=nextFilter;nextFilter='';}query='';page=1;}
    tab=nextTab;category=nextCategory;selected=nextSelected;month=selected.slice(0,7);
    const savedTrail=trailRoute(sub);
    if(reload){paused=false;loadConversations(nextConversation);return;}
    if(dailyDateOnly){paused=false;refreshDailyView(previousMonth);return;}
    // 归档内部翻日已在原视图加载，不能重挂载并打断搜索定位。
    if((changed||paused||recordPagePaused)&&category!=='conversations'){paused=false;render();restoreTrail(savedTrail);}
  }
  function moveDate(date){quietNavigate(category||tab,date);}
  function bind(){
    if(boundRoots.has(root))return;boundRoots.add(root);
    root.addEventListener('click',event=>{
      const button=event.target.closest('button');if(!button||!data)return;
      if(button.hasAttribute('data-journal-retry')){journal.stop();render();return;}
      if(button.dataset.journalPage){dayFocus=null;page=Number(button.dataset.journalPage);if(tab==='daily'&&!category)refreshDailyView(month,false);else render();window.scrollTo(0,0);return;}
      if(button.hasAttribute('data-fact-help')){
        const d=document.createElement('dialog');d.className='sm-cite ex-help';d.setAttribute('aria-label','特征说明');
        d.innerHTML='<div class="sm-cite-head">特征说明<button class="sm-link" autofocus>知道了</button></div><p>自动生成的特征仅供参考，不会进入 AI 的上下文，暂不支持删除或修改。</p>';
        root.append(d);d.querySelector('button').onclick=()=>d.close();d.onclose=()=>d.remove();d.showModal();return;
      }
      if(button.hasAttribute('data-unfold')){
        const body=button.previousElementSibling,folded=body.classList.toggle('sm-fold');
        button.setAttribute('aria-expanded',String(!folded));button.textContent=folded?'展开长消息 · '+body.textContent.length.toLocaleString()+' 字':'收起长消息 ↑';
        if(folded)body.scrollIntoView({block:'nearest'});return;
      }
      if(button.hasAttribute('data-close-entry')){button.closest('details').open=false;return;}
      if(button.hasAttribute('data-play')){
        const el=root.querySelector('.st-content');el.innerHTML='<button class="st-back" data-tab="rings">← 星轨</button><div id="sm-scratch"></div>';mountScratch(el.lastElementChild,data);return;
      }
      if(button.hasAttribute('data-cite')){cite(button.dataset.cite);return;}
      if(button.dataset.mode){ringMode=button.dataset.mode;page=1;render();return;}
      if(button.dataset.factPage){
        factPage=Number(button.dataset.factPage);
        pendingTrail={expanded:true,y:window.scrollY,focus:[...root.querySelectorAll('.st-content button')].indexOf(button)};render();return;
      }
      if(button.hasAttribute('data-feature-word')&&!button.dataset.thread)return chooseFeatureTerm(button);
      if(button.dataset.day){dayFocus=data.days&&button.dataset.feeling?{date:button.dataset.day,id:button.dataset.feeling}:null;showDay(button.dataset.day);return;}
      if(button.dataset.thread){
        if(category==='features')featureOrigin={selected,query,page,facet,y:window.scrollY,focus:[...root.querySelectorAll('.st-content button')].indexOf(button)};
        slide(()=>showThread(button.dataset.thread),1);window.scrollTo(0,0);return;}
      if(button.hasAttribute('data-facet')){facet=button.dataset.facet;page=1;render();return;}
      if(button.dataset.source){
        keepRing('conversations',button);
        if(ringOrigin&&button.hasAttribute('data-evidence-day'))ringOrigin.search=term;
        slide(()=>{focusTime=button.dataset.at;navigate('conversations',button.dataset.source);window.scrollTo(0,0)},'history');return;}
      if(button.dataset.tab){
        const order=['daily','rings','overview'];slide(()=>{
        forgetTrail();term='';facet='';
        if(tab===button.dataset.tab&&!category){query='';page=1;render();}else navigate(button.dataset.tab);},order.indexOf(button.dataset.tab)-order.indexOf(tab));
      }else if(button.dataset.date){moveDate(button.dataset.date);}
      else if(button.dataset.calToggle!==undefined){calMode=calMode==='week'?'month':'week';try{MemoryStore.setItem(MemoryStore.calendarKey,calMode)}catch(_){}render();}
      else if(button.dataset.week){
        const d=new Date(selected+'T12:00:00');d.setDate(d.getDate()+Number(button.dataset.week)*7);
        moveDate(dateKey(d.getFullYear(),d.getMonth(),d.getDate()));
      }
      else if(button.dataset.month){
        const [year,value]=month.split('-').map(Number),date=new Date(year,value-1+Number(button.dataset.month),1);
        moveDate(dateKey(date.getFullYear(),date.getMonth(),1));
      }else if(button.hasAttribute('data-today')){moveDate(today());}
      else if(button.hasAttribute('data-latest')){moveDate(latestDate());}
      else if(button.dataset.category){
        slide(()=>{
          facet=button.dataset.topic||'';bookTarget=button.dataset.book??null;focusTime='';
          const sub=button.dataset.category;
          nextFilter=button.dataset.state||'';
          navigate(sub,sub==='conversations'?data.conversations[0]?.date||null:selected);
          window.scrollTo(0,0);
        },1);
      }else if(button.hasAttribute('data-back')){slide(()=>navigate('overview'),-1);}
      else if(button.dataset.turn)turn206(Number(button.dataset.turn));
    });
    root.addEventListener('change',event=>{
      if(!data)return;
      if(event.target.id==='st-month-input'&&/^\d{4}-\d{2}$/.test(event.target.value))moveDate(event.target.value+'-01');
      if(event.target.matches('[data-journal-page-input]')&&tab==='daily'&&!category){dayFocus=null;page=Number(event.target.value)||1;refreshDailyView(month,false)}
    });
    root.addEventListener('keydown',event=>{if(data&&event.key==='Enter'&&event.target.matches('[data-journal-page-input]')&&tab==='daily'&&!category){dayFocus=null;page=Number(event.target.value)||1;refreshDailyView(month,false);event.preventDefault()}});
    root.addEventListener('change',event=>{if(event.target.matches('[data-page206]'))turn206(Number(event.target.value))});
    root.addEventListener('compositionend',event=>{if(event.target.matches('#sm-term,#st-search'))event.target.dispatchEvent(new Event('input',{bubbles:true}));});
    root.addEventListener('input',event=>{
      if(event.target.id==='sm-term'&&!event.isComposing){const pos=event.target.selectionStart;showThread(event.target.value);const input=root.querySelector('#sm-term');input.focus({preventScroll:true});input.setSelectionRange(pos,pos);return;}
      if(!data||event.target.id!=='st-search'||event.isComposing)return;
      const pos=event.target.selectionStart;query=event.target.value;page=1;render();
      const input=root.querySelector('#st-search');input.focus();try{input.setSelectionRange(pos,pos);}catch(_){}
    });
  }
  async function mount(nextMemory,nextRoute,signal=routeSignal){
    routeSignal=signal;
    const target=document.getElementById('strata-root');if(!target)return;
    root=target;bind();
    try{const savedMode=MemoryStore.getItem(MemoryStore.calendarKey);if(savedMode==='week'||savedMode==='month')calMode=savedMode;}catch(_){}
    const current=nextMemory||shell()?.current?.();
    // 空清单由外壳显示新建入口，不启动会覆盖入口的异步渲染。
    if(!current){
      journal?.stop();disposeRecordPage();
      forgetTrail();
      generation++;dataController?.abort();stopConversations();
      memoryKey=memory=data=loading=dataController=null;
      return;
    }
    const key=JSON.stringify([current.id,current.snapshotAt,!!current.local]);
    const route=nextRoute||shell().route();
    if(route.page&&route.page!=='visual'){
      paused=!!data?.days;journal?.stop();disposeRecordPage();
      archivePaused=category==='conversations';stopConversations();
      if(memoryKey!==key||dataController){
        generation++;dataController?.abort();dataController=null;
        memoryKey=null;memory=null;data=null;loading=null;root.replaceChildren();
      }
      return;
    }
    if(memoryKey===key){
      memory=current;
      if(data){data.label=current.label||data.label;applyRoute(route);}
      return loading;
    }
    journal?.stop();disposeRecordPage();paused=false;
    const version=++generation;
    dataController?.abort();stopConversations();
    forgetTrail();memory=current;memoryKey=key;data=null;loading=null;
    facet=term=focusTime='';selected=today();month=selected.slice(0,7);tab='daily';category=null;query='';page=1;conversationDate=null;
    // 同步清空，避免载入时显示上一个记忆体。
    root.innerHTML='<p class="st-empty">载入中…</p>';
    const controller=new AbortController();dataController=controller;
    loading=(async()=>{
      try{
        const value=await MemoryAPI.getMemoryData(current,{signal:controller.signal});
        if(version!==generation)return;
        data=normalise(value,current.label);restoreExperiences();
        selected=latestDate();month=selected.slice(0,7);
        applyRoute(shell().route());if(!root.querySelector('.st-tabs'))render();
      }catch(error){
        if(error.name==='AbortError'||version!==generation)return;
        root.innerHTML='<p class="st-empty">暂时无法载入。<button type="button" id="st-retry">重试</button></p>';
        root.querySelector('#st-retry').onclick=()=>{memoryKey=null;mount();};
      }finally{if(version===generation){dataController=null;loading=null;}}
    })();
    return loading;
  }
  // 让浏览器只保存新旧视口，不复制长列表或滚动容器。
  let flight,archiveReady;
  function slide(update,direction){
    if(typeof shell()?.transition==='function')return shell().transition(update,direction);
    if(matchMedia('(prefers-reduced-motion: reduce)').matches)return update();
    const history=direction==='history';
    if(!document.startViewTransition){
      update();document.querySelector('.main')?.animate?.([{opacity:.4,transform:`translateX(${history?'80vw':direction<0?'-22px':'22px'})`},{opacity:1,transform:'none'}],{duration:history?400:260,easing:'cubic-bezier(.22,.7,.2,1)'});return;
    }
    flight?.skipTransition();document.documentElement.dataset.slide=history?'history':direction<0?'prev':'next';
    const token=document.startViewTransition(async()=>{
      if(token!==flight)return;
      update();
      if(history&&archiveReady)await Promise.race([archiveReady,new Promise(resolve=>setTimeout(resolve,700))]);
    });flight=token;
    token.ready.catch(()=>{});token.finished.finally(()=>{if(flight===token){flight=null;delete document.documentElement.dataset.slide}});
  }
  return {mount,init:mount,slide,whenReady:()=>archiveReady,invalidate:()=>{journal?.clearCache?.();recordFlow?.clearCache?.()}};
})();
