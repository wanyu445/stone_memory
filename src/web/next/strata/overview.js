  // 首页以阅读为主。翻页只替换摘录，不重置书架与分类的滑动位置。
  let recentIndex=0,bookTarget=null;
  const glyphs={
    relation:'M13 6a4 4 0 1 1-8 0a4 4 0 1 1 8 0M2 20v-2a7 6 0 0 1 14 0v2M16 3a4 4 0 0 1 0 7M18 13q4 1 4 7',
    preference:'M12 21 4 13C-3 5 7 0 12 7C17 0 27 5 20 13Z',
    habit:'M6 4v3M18 4v3M3 10h18M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M8 15l3 3 5-5',
    eat:'M2 11h20q-1 9-10 9T2 11M8 21h8M6 8q-2-1 0-4M11 8q-2-2 0-6M16 8q-2-1 0-4',
    sleep:'M20 15A9 9 0 0 1 9 3a9.3 9.3 0 1 0 11 12M17 3v6M14 6h6',
    body:'M2 12h5l3-8 4 16 3-8h5',
    work:'M3 6h18v15H3ZM9 6V3h6v3M3 11q9 5 18 0M12 12v3',
    location:'M12 22Q4 14 4 10a8 8 0 1 1 16 0q0 4-8 12ZM15 10a3 3 0 1 0-6 0a3 3 0 1 0 6 0',
    misc:'M3 5h7l2 3h9v12H3Z',rules:'M12 3a4 4 0 1 0 0 8a4 4 0 1 0 0-8M4 21q0-7 8-7t8 7',
    pin:'M8 3h8l-1 7 4 4H5l4-4ZM12 14v7',quote:'M10 5Q3 8 4 17h6v-6H7M21 5q-7 3-6 12h6v-6h-3',report:'M5 3h10l4 4v14H5ZM9 11h6M9 15h4',
    chat:'M3 5q0-2 3-2h12q3 0 3 3v9q0 2-3 2h-8l-6 4 1-4q-2 0-2-3ZM8 9h8M8 12h5'
  };
  const glyph=k=>`<svg class="lib-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${glyphs[k]}"/></svg>`;

  function recentPage(events){
    const e=events[recentIndex];
    if(!e)return '<p class="sm-hint">还没有记录经历</p>';
    return `<button class="lib-excerpt" data-cite="${data.events.indexOf(e)}"><span class="lib-meta">${esc(fmt(e.date))}　${esc(e.time)}</span><span class="lib-prose">${esc(preview(e))}</span></button><div class="lib-turn"><button data-turn="-1" aria-label="更新一则" ${recentIndex?'':'disabled'}>‹</button><small>${recentIndex+1} / ${events.length}</small><button data-turn="1" aria-label="更早一则" ${recentIndex===events.length-1?'disabled':''}>›</button></div>`;
  }
  const recent=()=>data.events.filter(e=>e.kind==='summaries'&&e.summaryMode!=='hidden').sort((a,b)=>(b.date+b.time).localeCompare(a.date+a.time)).slice(0,10);
  const featureHelp='<button class="lib-help" data-fact-help aria-label="特征说明">?</button>';
  function overview(){
    const total=k=>count(k).toLocaleString();
    const heading=(k,name,meta)=>`<button class="lib-head" data-category="${k}"><strong>${esc(name)}</strong><span class="sm-count">${meta}</span><i>›</i></button>`;
    const books=data.notebooks.filter(b=>b.kind==='standard');
    const rows=recent();recentIndex=Math.min(recentIndex,Math.max(0,rows.length-1));
    const facetCounts=new Map(Object.entries(data.facetCounts||{}));if(!data.facetCounts)for(const f of data.features)facetCounts.set(f.category,1+(facetCounts.get(f.category)||0));
    const categories=Object.keys(facets).filter(k=>facetCounts.has(k));
    const person=memory.userName||data.userName;
    return `<section class="st-collection-list lib-home">
      ${heading('rules','人格设定',total('rules')+' 则')}
      ${heading('summaries','经历',total('summaries')+' 则')}
      ${rows.length?`<div class="sm-sheet lib-recent">${recentPage(rows)}</div>`:'<p class="sm-hint">还没有记录经历</p>'}
      <div class="lib-pins"><button data-category="anchors" data-state="event">${glyph('pin')}常驻经历 <small>${data.anchorCounts?.event??data.anchors.filter(e=>e.eventAnchor).length}</small></button><button data-category="anchors" data-state="retain">${glyph('quote')}常驻原文 <small>${data.anchorCounts?.retain??data.anchors.filter(e=>e.retainAnchor).length}</small></button></div>
      <div class="lib-about"><strong>${esc(person?'关于'+person:'特征')}</strong>${featureHelp}<button data-category="features" class="lib-head"><span class="sm-count">${total('features')} 条特征</span><i>›</i></button></div>
      ${categories.length?`<div class="lib-strip lib-facets">${categories.map(k=>`<button data-category="features" data-topic="${k}">${glyph(k)}<span>${facets[k]}</span><small>${facetCounts.get(k)}</small></button>`).join('')}</div>`:''}
      ${heading('notes','手记','笔记书架')}
      <div class="lib-strip lib-shelf">${books.map((b,i)=>b.isArchived?'':`<button data-category="notes" data-book="${i}">${cover(b)}<span>${esc(b.name)}</span><small>${b.visibility==='sealed'?'已封存':b.count+' 篇'}</small></button>`).join('')}<button data-category="dreams">${dreamCover()}<span>梦的记录</span><small>${total('dreams')} 篇</small></button></div>
      <div class="lib-files"><h3>档案</h3><button data-category="conversations">${glyph('chat')}全部对话 <small>${total('conversations')} 条</small><i>›</i></button>
      <details><summary>${glyph('report')}深搜报告<small>未接入</small><i>›</i></summary><p>当前快照没有保存深搜报告正文。关键词检索日志不是报告，不在这里展示。</p></details></div>
    </section>`;
  }
  function bindLibrary(){
    const panel=root.querySelector('.lib-recent');if(!panel)return;
    const rows=recent();let touch=null;
    const turn=n=>{const to=recentIndex+n;if(to<0||to>=rows.length)return;recentIndex=to;panel.innerHTML=recentPage(rows);};
    panel.addEventListener('click',e=>{const b=e.target.closest('[data-turn]');if(b)turn(+b.dataset.turn);});
    panel.addEventListener('touchstart',e=>{touch=e.touches.length===1?e.touches[0]:null;},{passive:true});
    panel.addEventListener('touchend',e=>{if(!touch)return;const dx=e.changedTouches[0].clientX-touch.clientX,dy=e.changedTouches[0].clientY-touch.clientY;touch=null;if(Math.abs(dx)>48&&Math.abs(dx)>Math.abs(dy)*1.6)turn(dx<0?1:-1);},{passive:true});
  }
