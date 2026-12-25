  // 对话按天获取。搜索只暂存本次命中的短摘录，不保留所有日期的正文。
  let archiveOwner=null;
  function disposeArchive(){
    const previous=archiveOwner;
    archiveOwner=null;
    previous?.close();
  }
  function mountArchive(el,date,time){
    disposeArchive();
    const source=data, sourceMemory=memory, lifetime=new AbortController(), size=20;
    const dates=source.conversations.filter(d=>validDate(d.date)).slice().sort((a,b)=>b.date.localeCompare(a.date));
    const days=new Map(dates.map(d=>[d.date,d]));
    const view=document.createElement('section');
    view.className='st-list sm-list-conversations ar191';
    el.replaceChildren(view);
    let active=validDate(date)?date:dates[0]?.date||today(), shown=active.slice(0,7);
    let dayRows=[],mode='day',dayPage=1,resultPage=1,focus=-1;
    let keyword='',hits=[],done=0,total=0,scanning=false;
    const paged=typeof MemoryAPI.readPage==='function',mock=!paged;
    const flow=createArchiveWorkflow({memory:sourceMemory,dates:[...days.keys()],size,
      getDay:MemoryAPI.getDay,readPage:MemoryAPI.readPage,label:conversationLabel,publish:paint});
    const observer=new MutationObserver(()=>{if(!alive()&&archiveOwner===owner)disposeArchive();});
    const owner=archiveOwner={close(){flow.close();lifetime.abort();observer.disconnect();}};
    const alive=()=>archiveOwner===owner&&data===source&&view.parentNode===el&&view.isConnected;
    observer.observe(document.documentElement,{childList:true,subtree:true});
    const q=s=>view.querySelector(s);
    const btn=(attr,label,disabled=false)=>`<button type="button" ${attr}${disabled?' disabled':''}>${label}</button>`;
    view.innerHTML=`<button type="button" class="st-back" data-back>← 记忆</button>
      <header class="st-list-head"><h2>全部对话</h2>${mock?'<small>快照模拟</small>':''}<span>${dates.reduce((n,d)=>n+Number(d.count||0),0).toLocaleString()} 条</span></header>
      <form class="ar-find" role="search"><input type="search" aria-label="搜索对话内容或说话人" placeholder="搜索对话或说话人" maxlength="160"><select aria-label="查找范围"><option value="all">全部日期</option><option value="day">当天</option></select><button type="submit">查找</button></form>
      <div class="ar-dates"><div class="ar-cal"></div><div class="ar-date-tools"><label>对话日期<input type="date" id="st-conversation-date" min="1000-01-01" max="9999-12-31"></label>${btn('data-ar-last','最近对话',!dates.length)}</div></div>
      <div class="ar-status" role="status"></div><div class="ar-nav"></div><div class="st-list-items"></div><div class="ar-nav"></div>`;
    const field=q('.ar-find input'), picker=q('#st-conversation-date'), listEl=q('.st-list-items'), status=q('.ar-status');
    function paint(s){
      if(!alive())return;
      ({mode,active,dayRows,dayPage,focus,keyword,hits,resultPage,done,total,scanning}=s);
      q('.ar-dates').hidden=mode==='results';
      if(mode==='results'){
        if(s.scroll||s.scope==='evidence'){field.value=keyword;q('.ar-find select').value=s.scope==='evidence'?'day':s.scope;}
        if(paged){
          const hint=s.phase==='loading'?'正在查找…':s.phase==='error'?'对话未能载入'+btn('data-ar-retry','重试'):s.resultTotal.toLocaleString()+' 条';
          status.innerHTML=`<span>${s.scope==='all'?'':esc(active)+' · '}${s.scope==='evidence'?'用户原文 ':''}「${esc(keyword)}」· ${hint}</span>`+btn('data-ar-clear','退出');
          if(s.phase==='results')results(s.resultPages);
          else{pager(0,1);listEl.replaceChildren();}
          if(s.scroll)scroll(status);
          return;
        }
        const action=scanning?btn('data-ar-pause','暂停'):s.remaining?btn('data-ar-go','继续查找'):s.failures?btn('data-ar-go','重试失败日期'):'';
        status.innerHTML=`<span>${s.scope==='evidence'?esc(active)+' · 用户原文 ':''}「${esc(keyword)}」· ${hits.length} 条 · 已查 ${done}/${total} 天${s.failures?' · '+s.failures+' 天失败':''}</span>`+action+btn('data-ar-clear','退出');
        results();
        if(!hits.length&&!scanning){
          if(!total)listEl.textContent=s.scope==='day'?'这一天没有对话':'暂无对话';
          else if(done===s.failures)listEl.textContent=done?'对话未能载入':'已暂停查找';
        }
        if(s.scroll)scroll(status);
      }else if(s.phase==='loading'){
        if(!keyword)field.value='';
        shown=active.slice(0,7);calendar();pager(0,1);listEl.replaceChildren();
        status.innerHTML='正在读取 '+esc(active)+'…'+(keyword?btn('data-ar-return','返回检索结果'):'');
      }else if(s.phase==='error'){
        status.innerHTML='对话未能载入'+btn('data-ar-retry','重试')+(keyword?btn('data-ar-return','返回检索结果'):'');
      }else{
        renderDay(s.scroll,s.dayTotal,s.dayPages);
        if(s.phase==='missing')status.prepend('原消息已变更或无法唯一定位。');
      }
    }
    function calendar(){
      picker.value=active;
      const [year,m]=shown.split('-').map(Number);
      const startDay=(new Date(year,m-1,1).getDay()+6)%7, endDay=new Date(year,m,0).getDate();
      let cells='<span></span>'.repeat(startDay);
      for(let d=1;d<=endDay;d++){
        const key=dateKey(year,m-1,d),n=days.get(key)?.count||0,level=n>=200?3:n>100?2:n?1:0;
        cells+=btn(`data-ar-day="${key}" data-heat="${level}" aria-pressed="${key===active}" aria-label="${key}，${n} 条" title="${key} · ${n} 条"`,d);
      }
      q('.ar-cal').innerHTML=`<div class="ar-month">${btn('data-ar-month="-1" aria-label="上个月"','‹',shown==='1000-01')}<span>${year} 年 ${m} 月</span>${btn('data-ar-month="1" aria-label="下个月"','›',shown==='9999-12')}</div><div class="ar-grid">${[...'一二三四五六日'].map(x=>`<small>${x}</small>`).join('')}${cells}</div>`;
    }
    function pager(n,p,max=Math.ceil(n/size)){
      view.querySelectorAll('.ar-nav').forEach(nav=>{
        nav.hidden=max<2;
        nav.innerHTML=max<2?'':`<form>${btn(`data-ar-page="${p-1}"`,'上一页',p<=1)}<input type="number" aria-label="页码" inputmode="numeric" min="1" max="${max}" value="${p}" required><span>/ ${max}</span><button type="submit">跳转</button>${btn(`data-ar-page="${p+1}"`,'下一页',p>=max)}</form>`;
      });
    }
    function scroll(node){
      requestAnimationFrame(()=>{if(alive()&&node&&view.contains(node))node.scrollIntoView({block:'start'});});
    }
    const pattern=()=>new RegExp(keyword.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'iu');
    function highlight(text){
      if(!keyword)return esc(text);
      const re=new RegExp(pattern().source,'giu');let html='',last=0;
      for(const match of text.matchAll(re)){
        html+=esc(text.slice(last,match.index))+'<mark>'+esc(match[0])+'</mark>';last=match.index+match[0].length;
      }
      return html+esc(text.slice(last));
    }
    function renderDay(visit=false,count=dayRows.length,pages){
      status.innerHTML=`<span>${active} · ${count.toLocaleString()} 条</span>`+(keyword?btn('data-ar-return','返回检索结果'):btn('data-ar-near="-1"','前一天',!dates.some(d=>d.date<active))+btn('data-ar-near="1"','后一天',!dates.some(d=>d.date>active)));
      pager(count,dayPage,pages);
      const first=paged?0:(dayPage-1)*size;
      listEl.innerHTML=(paged?dayRows:dayRows.slice(first,first+size)).map((e,i)=>`<div class="st-list-item${i+first===focus?' sm-located':''}">${card(e)}</div>`).join('')||'<p class="ar-empty">这一天没有对话</p>';
      const target=q('.sm-located');
      if(target){
        const body=target.querySelector('.sm-body');
        if(body){body.classList.remove('sm-fold');target.querySelector('[data-unfold]')?.remove();if(keyword)body.innerHTML=highlight(body.textContent);}
        if(keyword){const speaker=target.querySelector('header strong');if(speaker)speaker.innerHTML=highlight(speaker.textContent);}
      }
      if(visit)scroll(target?.querySelector('mark')||target||status);
    }
    async function openDay(key,target=null,route=true){
      if(!alive()||!validDate(key))return;
        if(route){conversationDate=key;quietNavigate('conversations',key);}
        return flow.open(key,target);
    }
    function results(pages){
      const first=paged?0:(resultPage-1)*size;
      pager(hits.length,resultPage,pages);
      listEl.innerHTML=(paged?hits:hits.slice(first,first+size)).map((h,i)=>btn(`class="ar-hit" data-ar-hit="${first+i}"`,`<small>${esc(h.date)} ${esc(h.time)} · ${highlight(h.name)}</small><span>${highlight(h.excerpt)}</span>`)).join('')||(scanning?'':`<p class="ar-empty">${paged?'没有匹配内容':'已读取的日期中没有匹配内容'}</p>`);
    }
    function find(){
      const text=field.value.trim();
      if(!text){openDay(active);return;}
      return flow.search(text,q('.ar-find select').value);
    }
    function turn(p){
      return flow.turn(p);
    }
    const listen=(type,handler)=>view.addEventListener(type,e=>{if(alive())handler(e);},{signal:lifetime.signal});
    listen('submit',e=>{
      e.preventDefault();e.stopPropagation();
      if(e.target.matches('.ar-find'))find();else turn(Number(e.target.querySelector('input').value));
    });
    listen('change',e=>{
      if(e.target!==picker)return;
      e.stopPropagation();if(picker.validity.valid&&validDate(picker.value))openDay(picker.value);else picker.value=active;
    });
    listen('input',e=>{if(e.target===field&&!field.value&&keyword)openDay(active);});
    listen('click',e=>{
      const button=e.target.closest('button');if(!button||button.disabled||button.matches('[data-back],[data-unfold]'))return;
      e.stopPropagation();const d=button.dataset;
      if(d.arDay)openDay(d.arDay);
      else if(d.arMonth){const [y,m]=shown.split('-').map(Number),v=new Date(y,m-1+Number(d.arMonth),1);shown=dateKey(v.getFullYear(),v.getMonth(),1).slice(0,7);calendar();}
      else if(d.arLast!==undefined)openDay(dates[0].date);
      else if(d.arNear){const next=d.arNear==='1'?dates.slice().reverse().find(x=>x.date>active):dates.find(x=>x.date<active);if(next)openDay(next.date);}
      else if(d.arPage)turn(Number(d.arPage));
      else if(d.arRetry!==undefined)flow.retry();
      else if(d.arPause!==undefined)flow.pause();
      else if(d.arGo!==undefined)flow.more();
      else if(d.arClear!==undefined)openDay(active);
      else if(d.arHit!==undefined){const hit=hits[Number(d.arHit)];if(hit)openDay(hit.date,{hit});}
      else if(d.arReturn!==undefined)flow.back();
    });
    const word=ringOrigin?.search;
    if(word)delete ringOrigin.search;
    archiveReady=(word?flow.evidence(active,word):openDay(active,time?{time}:null,false)).then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  }
