  function weekStartOf(dateStr){
    const d=new Date(dateStr+'T12:00:00');
    d.setDate(d.getDate()-((d.getDay()+6)%7));
    return d;
  }
  // 以已知朔时和平均朔望月估算北京时间正午的月相，只作周历图示。
  function moonMark(key){
    const cycles=(Date.parse(key+'T12:00:00+08:00')-Date.UTC(2000,0,6,18,14))/(29.53059*86400000);
    const phase=cycles-Math.floor(cycles),c=Math.cos(phase*Math.PI*2);
    const side=phase<.5?1:0,edge=Math.abs(c*7).toFixed(2);
    return `<svg viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" stroke-width=".8"/><path fill="currentColor" d="M9 2A7 7 0 0 ${side} 9 16A${edge} 7 0 0 ${c>0?1-side:side} 9 2Z"/></svg>`;
  }
  const lunarDate=new Intl.DateTimeFormat('zh-CN-u-ca-chinese',{month:'long',day:'numeric',timeZone:'Asia/Shanghai'});
  function lunarName(key){
    if(lunarDate.resolvedOptions().calendar!=='chinese')return '';
    const parts=lunarDate.formatToParts(new Date(key+'T12:00:00+08:00'));
    const n=Number(parts.find(p=>p.type==='day')?.value);
    if(n===1)return parts.find(p=>p.type==='month')?.value||'初一';
    if(n===10||n===20||n===30)return ['','初十','二十','三十'][n/10];
    return n>1&&n<30?['初','十','廿'][Math.floor(n/10)]+'一二三四五六七八九'[n%10-1]:'';
  }
  function dayCell(key,label,counts){
    const n=counts.get(key)||0,has=counts.has(key),now=key===today(),week=calMode==='week';
    const weekday='日一二三四五六'[new Date(key+'T12:00:00').getDay()];
    return `<button type="button" data-date="${key}" class="${key===selected?'is-selected ':''}${has?'has-entry ':''}${now?'is-today':''}" aria-pressed="${key===selected}" ${now?'aria-current="date"':''} aria-label="${key} 周${weekday}，${n?n+' 则记录':has?'有特征':'暂无记录'}"><b>${label}</b>${week?`<small>${key.slice(0,7)!==month?Number(key.slice(5,7))+'月':lunarName(key)}</small>`:''}<i style="--day-size:${Math.min(18,3+Math.sqrt(n)*3)}px"></i></button>`;
  }
  function calendar(){
    const [y,m1]=month.split('-').map(Number),m=m1-1;
    const set=new Map();
    if(data.days)for(const d of data.days)set.set(d.date,d.summaries);
    else for(const e of data.events)set.set(e.date,(set.get(e.date)||0)+1);
    for(const f of data.features)if(!set.has(f.date))set.set(f.date,0);
    const week=calMode==='week';
    let cells='';
    if(week){
      const start=weekStartOf(selected);
      for(let i=0;i<7;i++){
        const d=new Date(start);d.setDate(start.getDate()+i);
        cells+=dayCell(dateKey(d.getFullYear(),d.getMonth(),d.getDate()),d.getDate(),set);
      }
    }else{
      const first=(new Date(y,m,1).getDay()+6)%7,days=new Date(y,m+1,0).getDate();
      for(let i=0;i<first;i++)cells+='<span aria-hidden="true"></span>';
      for(let d=1;d<=days;d++)cells+=dayCell(dateKey(y,m,d),d,set);
    }
    const nav=week?'week':'month';
    const spanStart=week?weekStartOf(selected):new Date(y,m,1,12);
    const spanEnd=new Date(spanStart);spanEnd.setDate(spanStart.getDate()+(week?6:new Date(y,m+1,0).getDate()-1));
    const iso=d=>dateKey(d.getFullYear(),d.getMonth(),d.getDate());
    const from=iso(spanStart),to=iso(spanEnd),recorded=[...set.keys()].filter(d=>d>=from&&d<=to).length;
    const caption=`${m1} 月`;
    return `<section class="st-calendar almanac${week?' is-week':''}" aria-label="${week?'按周':'按月'}选择日子">
      <div class="st-month"><button type="button" data-${nav}="-1" aria-label="上一${week?'周':'个月'}">‹</button><button type="button" class="st-month-title" data-cal-toggle aria-expanded="${!week}" aria-label="${y} 年 ${caption}，${week?'展开整月':'收起为周'}"><small>${y} 年</small>${caption}<span aria-hidden="true">${week?'⌄':'⌃'}</span></button><button type="button" data-${nav}="1" aria-label="下一${week?'周':'个月'}">›</button></div>
      <div class="st-week">${[...'一二三四五六日'].map(w=>`<span>${w}</span>`).join('')}</div><div class="st-days">${cells}</div>
      <div class="st-calendar-foot"><span>${moonMark(selected)}${week?'本周':'本月'} · ${recorded} 天有记录</span><button data-today type="button">今天</button><button data-latest type="button">最近记录</button></div></section>`;
  }
  function bindCalendar(){
    const cal=root.querySelector('.almanac');let start=null;
    cal.onpointerdown=e=>{if(e.isPrimary&&e.button===0)start={x:e.clientX,y:e.clientY,id:e.pointerId};};
    cal.onpointercancel=()=>{start=null;};
    cal.onpointerup=e=>{
      if(start?.id!==e.pointerId)return;
      const dx=e.clientX-start.x,dy=e.clientY-start.y;start=null;
      if(Math.abs(dx)<36||Math.abs(dx)<1.6*Math.abs(dy))return;
      cal.querySelector(dx<0?'.st-month>button:last-child':'.st-month>button:first-child').click();
    };
  }
  function dayFact(f){
    const link=data.topics.find(t=>f.text.includes(t));
    return `<div class="day-fact"><small>${esc(facets[f.category]||'其他')} · 重要度 ${esc(f.importance??'—')}</small><div class="sm-body">${esc(f.text)}</div>${link?`<button class="sm-link" data-thread="${esc(link)}">${esc(link)} · 脉络 ›</button>`:''}</div>`;
  }
  function journalView(){
    const rows=data.events.filter(e=>e.date===selected).sort((a,b)=>(a.time||'99:99').localeCompare(b.time||'99:99'));
    const firstDate=datesOf().filter(validDate).sort()[0]||selected;
    const dayNo=Math.round((Date.parse(selected+'T12:00:00')-Date.parse(firstDate+'T12:00:00'))/86400000)+1;
    const facts=data.features.filter(f=>f.date===selected);
    const chars=rows.reduce((n,e)=>n+(e.text||'').length,0);
    const n=journalPage?.eventTotal??rows.length,f=journalPage?.factTotal??facts.length;
    const pages=journalPage?.pages||1;
    const pager=pages>1?`<div class="ex-pages"><button data-journal-page="${page-1}" ${page===1?'disabled':''}>上一页</button><input aria-label="跳转页码" value="${page}" type="number" min="1" max="${pages}" inputmode="numeric" data-journal-page-input><span>/ ${pages}</span><button data-journal-page="${page+1}" ${page>=pages?'disabled':''}>下一页</button></div>`:'';
    const meta=[dayNo>0?`第 ${dayNo} 天`:'',n?`${n} 则`:'',f?`${f} 条特征`:chars&&!pager?`${chars.toLocaleString('zh-CN')} 字`:''].filter(Boolean).join(' · ');
    return `<section class="st-journal"><header class="st-day-title"><div><h2>${fmt(selected)} <small>周${'日一二三四五六'[new Date(selected+'T12:00:00').getDay()]}</small></h2><p class="st-day-sub">${esc(meta)}</p></div></header>${rows.length||facts.length?`<div class="st-timeline">${rows.map(e=>`<div class="st-event"><div class="st-event-time ${anchored(e)?'sm-pinned':''}" title="${anchored(e)}">${esc(e.time||'未注明')}<i></i></div>${card(e)}</div>`).join('')}${facts.length?`<div class="st-event day-end"><div class="st-event-time">小结<i></i></div><section class="sm-sheet day-notes"><header>这一天记住的 ${featureHelp}<small>${facts.length} 条特征</small></header>${facts.slice(0,3).map(dayFact).join('')}${facts.length>3?`<details><summary>再看 ${facts.length-3} 条</summary>${facts.slice(3).map(dayFact).join('')}</details>`:''}</section></div>`:''}</div>`:`<div class="st-empty"><span class="st-empty-art" aria-hidden="true"></span><span>暂无记录</span></div>`}${pager}${trace(selected)}</section>`;
  }
  function daily(){return calendar()+journalView()}
