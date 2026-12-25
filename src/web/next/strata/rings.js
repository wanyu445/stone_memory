let lastSky='';
function mountRings(el, data, month, onMonth, onDay, term) {
  const skyKey=JSON.stringify([memory.id,month,term]);
  const animate=skyKey!==lastSky;lastSky=skyKey;
  const days = new Map(), query = String(term || '').trim().toLowerCase();
  for (const e of data.events || []) {
    const d = e.date;
    if (!/^\d{4}-(0[1-9]|1[012])-(0[1-9]|[12]\d|3[01])$/.test(d)) continue;
    if (!days.has(d)) days.set(d, { count:0, hits:0, event:false, retain:false });
    const day = days.get(d);
    day.count++;
    if (query && !String(e.text || e.content || '').toLowerCase().includes(query)) continue;
    day.hits++;
    day.event ||= !!e.eventAnchor;
    day.retain ||= !!e.retainAnchor;
  }
  if(data.days){
    const matches=new Map((data.matchedDays||[]).map(d=>[d.date,d.summaries]));
    for(const d of data.days)if(d.summaries)days.set(d.date,{...days.get(d.date),count:d.summaries,hits:query?matches.get(d.date)||0:d.summaries});
  }
  const dates = [...days.keys()].sort();
  // 自然年始终有十二轨；空月保留位置，不能把四月画在第一轨。
  const pad=n=>String(n).padStart(2,'0');
  const year=month.slice(0,4),index=+month.slice(5)-1;
  const bounds=[year,today().slice(0,4),...dates.map(d=>d.slice(0,4))].sort();
  const years=Array.from({length:+bounds.at(-1)-Number(bounds[0])+1},(_,i)=>String(Number(bounds[0])+i).padStart(4,'0'));
  const page=Array.from({length:12},(_,i)=>`${year}-${pad(i+1)}`);
  const step=85/12,tau=Math.PI*2;
  const point = (r,t) => {
    const a = tau*t-Math.PI/2;
    return `${(150+r*Math.cos(a)).toFixed(2)},${(115+r*Math.sin(a)).toFixed(2)}`;
  };
  const arc = (r,a=0,b=1) => {
    const n = Math.ceil((b-a)*220), pts = [];
    for(let j=0;j<=n;j++) pts.push(point(r,a+(b-a)*j/n));
    return 'M'+pts.join('L')+(b-a===1?'Z':'');
  };
  // 明暗由当日经历决定，轻微偏移仅在各自的日期扇区内，转动后仍指向原日期。
  const orbit=(r,w,opacity,dash='none')=>`<circle cx="150" cy="115" r="${r}" stroke-width="${w}" opacity="${opacity}" stroke-dasharray="${dash}"/>`;
  const ray=(a,b,t,opacity,w=.38)=>`<path d="M${point(a,t)}L${point(b,t)}" stroke-width="${w}" opacity="${opacity}"/>`;
  let grid='',compass='',marks='',stars='',targets='',focusDays=[],focusRadius=0;
  if(page.length){
    grid+=orbit(104,.45,.5)+orbit(101,.34,.36)+orbit(96,.5,.34,'.4 2.3');
    for(let j=0;j<144;j++)grid+=ray(j%12?101:98,j%12===0?108:j%3===0?105:103,j/144,j%12?.36:.65,j%12?.36:.58);
    for(let j=0;j<12;j++)grid+=ray(13,96,j/12,j%3===0?.15:.08);
    // 中心方向标不随拨盘旋转，不占用日期轨道。
    compass=`<g transform="translate(150 115)" stroke-width=".53" opacity=".89" pointer-events="none">
      ${[0,90,180,270].map(a=>`<g transform="rotate(${a})"><path d="M-1.9-1.9 0-${a%180?9:12} 1.9-1.9"/><path d="M0-1.9V-${a%180?9:12}L1.9-1.9Z" stroke="none" fill="currentColor"/><path d="M3.3-3.3 5.6-5.6" stroke-width=".4"/></g>`).join('')}
    </g>`;
  }
  const sky=[];
  page.forEach((m,i)=>{
    const active=i===index,count=new Date(Date.UTC(+m.slice(0,4),+m.slice(5),0)).getUTCDate();
    const track=13+(i+.55)*step;
    const dates=Array.from({length:count},(_,k)=>`${m}-${pad(k+1)}`);
    if(active){focusDays=dates;focusRadius=track;}
    grid+=`<g data-orbit="${m}">${orbit(track,active?.62:.36,active?.55:.26)}</g>`;
    if(active)grid+=orbit(track+2.2,.4,.4,'1 2.5');
    targets+=`<path d="${arc(track)}" stroke-width="${step}" data-rm="${m}"/>`;
    dates.forEach((d,k)=>{
      const day=days.get(d);if(!day?.hits)return;
      targets+=`<path d="${arc(track,k/count,(k+1)/count)}" stroke-width="${step}" data-rd="${d}"><title>${d} · ${day.hits} 则</title></path>`;
      const seed=Number(d.replaceAll('-','')),phase=Math.sin(seed*573.19),shift=Math.sin(seed*77.147);
      const t=(k+.5+.3*phase)/count,r=track+shift*Math.min(4,step*.36),p=point(r,t),[x,y]=p.split(',').map(Number);
      sky.push({x,y,t,r,p,active,day,rank:day.hits+phase*.8+(day.event||day.retain?30:0)});
    });
  });
  // 空间限距优先于增加符号：再多日期也不会形成一串等大的珠子。
  const bright=[];
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  for(const a of sky.sort((a,b)=>b.rank-a.rank)){
    if(bright.length<16&&bright.every(b=>distance(a,b)>28))bright.push(a);
  }
  // 仅在脉络模式连接同一关键词命中的日期；线表示共同命中，不表示因果。
  if(query){
    const lines=[];
    for(const a of bright.slice(0,4)){
      if(a.taken)continue;
      a.taken=true;a.delay=lines.length*65;let from=a,angle=0;
      for(let j=0;j<3;j++){
        const near=sky.filter(b=>!b.taken&&b!==a&&distance(from,b)>11&&distance(from,b)<46&&
          (!j||Math.cos(Math.atan2(b.y-from.y,b.x-from.x)-angle)>.08))
          .sort((b,c)=>distance(from,b)-distance(from,c));
        if(!near.length)break;
        const to=near[0];to.taken=true;to.delay=65*(lines.length+1);lines.push('M'+from.p+'L'+to.p);angle=Math.atan2(to.y-from.y,to.x-from.x);from=to;
      }
    }
    marks+=lines.map((line,i)=>`<path class="chain206" style="--wait:${i*65+115}ms" pathLength="1" d="${line}" stroke-width=".5" opacity=".62"/>`).join('');
  }
  for(const a of sky){
    const appear=`class="star206" style="--wait:${a.delay??Math.round(a.t*480)}ms"`;
    const v=Math.min(1,Math.log2(a.day.hits+1)/4),i=bright.indexOf(a);
    if(i>=0){
      const size=i<3 ? .96 : i<8 ? .64 : .42;
      if(i<9&&!query)for(let j=0;j<12;j++)marks+=`<path ${appear} d="${arc(a.r,a.t-(j+1)*.008,a.t-j*.008)}" stroke-width="${.4+size*.42}" opacity="${.75*(1-j/12)}"/>`;
      stars+=`<g ${appear} transform="translate(${a.p}) scale(${size})" stroke="none" fill="currentColor"><path d="M0-8C.55-1 .9-.62 5.6 0C.9.62.55 1 0 8C-.55 1-.9.62-5.6 0C-.9-.62-.55-1 0-8Z"/><path d="M-2.8-2.8 2.8 2.8M-2.8 2.8 2.8-2.8" stroke="currentColor" stroke-width=".38" opacity=".72"/></g>`;
    }else{
      const size=a.taken ? .86 : a.active ? .92 : .21+v*.46;
      marks+=`<circle ${appear} cx="${a.x}" cy="${a.y}" r="${size}" fill="currentColor" stroke="none" opacity="${a.taken||a.active ? .75 : .26+v*.44}"/>`;
    }
  }
  const yearIndex=years.indexOf(year);
  const prev=index?page[index-1]:yearIndex>0?years[yearIndex-1]+'-12':null;
  const next=index<11?page[index+1]:yearIndex+1<years.length?years[yearIndex+1]+'-01':null;
  const navHtml=`<div class="sm-rings-nav">
    <button type="button" aria-label="上个月" ${prev?'':'disabled'}>‹</button>
    <label>${year} 年<span aria-hidden="true">⌄</span><select aria-label="选择年份" data-ring-year>${years.map(y=>`<option value="${y}" ${y===year?'selected':''}>${y} 年</option>`).join('')}</select></label>
    <label>${index+1} 月<span aria-hidden="true">⌄</span><select aria-label="选择月份" data-ring-month>${page.map((m,i)=>`<option value="${m}" ${index===i?'selected':''}>${i+1} 月</option>`).join('')}</select></label>
    <button type="button" aria-label="下个月" ${next?'':'disabled'}>›</button></div>`;
  el.innerHTML = `<div class="sm-rings"><div class="dial-disc"><svg viewBox="0 0 300 230" fill="none" stroke="currentColor" stroke-linejoin="round" aria-label="${page.length?`${page[0]} 至 ${page[page.length-1]}，由内向外，每月一圈`:'暂无记忆'}"><g class="dial-wheel"><g pointer-events="none" class="${animate?'sky206':''}">${grid}${marks}${stars}</g><g stroke="transparent" pointer-events="stroke">${targets}</g></g>${compass}<g class="dial-needle" pointer-events="none" visibility="hidden"><path d="M150 7l-2-5h4Z" fill="currentColor"/><path d="M150 6V${115-focusRadius}" stroke-width=".62" opacity=".7"/><circle cx="150" cy="${115-focusRadius}" r="3.7" stroke-width="1"/></g></svg></div><button type="button" class="dial-day" hidden></button>${navHtml}</div>`;
  const svg=el.querySelector('svg'),wheel=svg.querySelector('.dial-wheel'),needle=svg.querySelector('.dial-needle'),readout=el.querySelector('.dial-day');
  let angle=0,drag=null,chosen='';
  const theta=e=>{const r=svg.getBoundingClientRect();return Math.atan2(e.clientY-r.top-r.height/2,e.clientX-r.left-r.width/2);};
  function spin(next,snap){
    const n=focusDays.length;if(!n)return;
    const j=Math.round(-next*n/tau-.5),i=(j%n+n)%n;
    angle=snap?-(j+.5)*tau/n:next;
    wheel.style.transition=snap&&!matchMedia('(prefers-reduced-motion: reduce)').matches?'transform .16s ease-out':'none';
    wheel.style.transform=`rotate(${angle}rad)`;needle.setAttribute('visibility','visible');
    chosen=focusDays[i];readout.dataset.chosen=chosen;const hits=days.get(chosen)?.hits||0;
    readout.hidden=false;readout.disabled=!hits;
    readout.textContent=`${+chosen.slice(5,7)} 月 ${i+1} 日 · ${hits?hits+' 则经历  ›':query?'无匹配':'暂无经历'}`;
  }
  if(restoreDial){const i=focusDays.indexOf(restoreDial);restoreDial='';if(i>=0)spin(-(i+.5)*tau/focusDays.length,true);}
  readout.onclick=()=>{if(chosen&&!readout.disabled)onDay(chosen);};
  // 无指针序列时也支持辅助技术触发的点击。
  svg.onclick=e=>{if(e.detail===0&&e.target.dataset.rd)onDay(e.target.dataset.rd);};
  svg.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0||!focusDays.length)return;
    const r=svg.getBoundingClientRect(),radius=Math.hypot(e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2)*230/r.height;
    if(radius<12||radius>113)return;
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,last:theta(e),target:e.target.dataset,moving:false};
    svg.setPointerCapture(e.pointerId);
  };
  svg.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    if(!drag.moving&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5)return;
    drag.moving=true;const a=theta(e),delta=a-drag.last;drag.last=a;
    spin(angle+Math.atan2(Math.sin(delta),Math.cos(delta)),false);
  };
  svg.onpointerup=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const {moving,target:{rd,rm}}=drag;drag=null;
    if(moving)spin(angle,true);else if(rd)onDay(rd);else if(rm)onMonth(rm);
  };
  svg.onlostpointercapture=svg.onpointercancel=()=>{if(drag?.moving)spin(angle,true);drag=null;};
  svg.setAttribute('tabindex','0');svg.setAttribute('aria-label','日期拨盘，左右方向键逐日选择，回车查看当天经历');
  svg.onkeydown=e=>{if(e.key==='Enter')readout.click();else if(['ArrowRight','ArrowLeft'].includes(e.key)&&focusDays.length){e.preventDefault();spin(chosen?angle+(e.key==='ArrowRight'?-1:1)*tau/focusDays.length:-Math.PI/focusDays.length,true);}};
  const nav=el.querySelector('.sm-rings-nav');
  nav.firstElementChild.onclick=()=>prev&&onMonth(prev);
  nav.lastElementChild.onclick=()=>next&&onMonth(next);
  nav.querySelector('[data-ring-year]').onchange=e=>onMonth(e.target.value+month.slice(4));
  nav.querySelector('[data-ring-month]').onchange=e=>onMonth(e.target.value);
}

  // 月摘只摘录本月经历的原句。特征用于分栏，不作为引用正文或发生日期。
  let ringMode='digest';
  const digestIndex=new WeakMap();
  function phrases(text){
    const result=new Set();
    for(const word of text.toLowerCase().match(/[a-z][a-z0-9_-]{2,}|[\u3400-\u9fff]{2,}/g)||[]){
      if(/^[a-z]/.test(word)){result.add(word);continue;}
      for(let n=2;n<=4;n++)for(let i=0;i+n<=word.length;i++)result.add(word.slice(i,i+n));
    }
    return result;
  }
  function digestFor(rows){
    const cached=digestIndex.get(data);
    if(cached&&cached.month===month&&cached.events===data.events&&cached.features===data.features)return cached.html;
    const index=new Map();
    for(const f of data.features)for(const key of phrases(f.text)){
      if(!index.has(key))index.set(key,[]);
      index.get(key).push(f);
    }
    const groups=new Map();
    for(const e of rows){
      const body=preview(e).trim();
      if(!body)continue;
      const sentences=body.match(/[^。！？\n]+[。！？]*[”」]?/gu)||[body];
      let best=null;
      for(const piece of sentences){
        const line=piece.trim();if(line.length<6)continue;
        const scores=new Map();
        for(const key of phrases(line)){
          const matches=index.get(key);
          if(!matches||matches.length>Math.max(6,data.features.length*.025))continue;
          for(const f of matches){
            if(f.date&&f.date>e.date)continue;
            const weight=(/^[a-z]/.test(key)?1.5:Math.min(key.length-1,3)**2)/Math.sqrt(matches.length);
            scores.set(f,(scores.get(f)||0)+weight);
          }
        }
        for(const [f,raw] of scores){
          const same=f.date===e.date;
          // 四个字的重叠会同时命中多个短片段，不能当成多份证据。
          if(raw<(same?3:22))continue;
          const score=raw*(same?4:1)/Math.max(1,line.length/72);
          if(!best||score>best.score)best={score,line,category:f.category};
        }
      }
      const k=best?.category||'unclassified';
      if(!groups.has(k))groups.set(k,[]);
      groups.get(k).push({e,line:best?.line||sentences.find(x=>x.length>=10)||body,rank:(anchored(e)?5:0)+(Number(e.importance)||0)+Math.min(2,(best?.score||0)/20)});
    }
    // 每类优先展示锚点和重要经历；第二段优先选择另一天。
    const sections=[];
    for(const [k,label] of Object.entries({...facets,unclassified:'其他经历'})){
      const candidates=groups.get(k);if(!candidates?.length)continue;
      candidates.sort((a,b)=>b.rank-a.rank);
      const first=candidates[0], other=candidates.find(c=>c.e.date!==first.e.date&&c.line!==first.line);
      const chosen=[first,other].filter(Boolean).sort((a,b)=>a.e.date.localeCompare(b.e.date));
      sections.push(`<section><h4>${label}</h4><p>${chosen.map(({e,line})=>`<button type="button" data-cite="${data.events.indexOf(e)}" aria-haspopup="dialog">${esc(line)}</button>`).join(' ')}</p></section>`);
    }
    const html=sections.length?`<article class="sm-sheet sm-digest"><h3>${Number(month.slice(5))} 月记忆摘录</h3><p class="sm-subtle">按特征匹配分组 · 轻点下划线查看原摘要</p>${sections.join('')}</article>`:'<p class="sm-hint">这个月暂无经历</p>';
    digestIndex.set(data,{month,events:data.events,features:data.features,html});return html;
  }
  function cite(index){
    const e=data.events[Number(index)];if(e?.kind!=='summaries')return;
    const dialog=document.createElement('dialog');dialog.className='sm-cite';dialog.setAttribute('aria-label','引用的摘要');
    dialog.innerHTML=`<div class="sm-cite-head">${tab==='rings'?'引用的摘要':'经历'}<button class="sm-link" autofocus>关闭</button></div>${card(e)}`;
    root.append(dialog);
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    dialog.addEventListener('click',event=>{
      const box=dialog.getBoundingClientRect();
      if(event.target.closest('button')||event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)dialog.close();
    });
    dialog.showModal();
  }
  function ringView(){
    const events=data.events.filter(e=>e.kind==='summaries');
    const evidence=term?(journalPage?.evidence?{facts:journalPage.evidence.facts,factsTotal:journalPage.evidence.factsTotal,days:journalPage.evidence.days.map(d=>({...d,available:data.conversations.some(x=>x.date===d.date)}))}:createEvidenceWorkflow(data).lookup(term)):null;
    const hits=evidence&&!journalPage?.evidence?evidence.summaries:events.filter(e=>term||e.date.startsWith(month)).sort((a,b)=>b.date.localeCompare(a.date));
    const total=journalPage?.total??hits.length;
    const words=data.topics;
    return `<div class="sm-tools"><label class="st-search"><span>脉络</span><input type="search" id="sm-term" value="${esc(term)}" placeholder="在经历中找人或事"></label><button class="sm-link" data-play>刮刮乐 ›</button></div>
      <div class="sm-terms">${words.slice(0,6).map(t=>`<button data-thread="${esc(t)}">${esc(t)}</button>`).join('')}</div>
      <div id="sm-stone"></div><p class="sm-hint">${count('summaries')?(term?'本年星点对应命中日期 · 下方列出全部年份':'内圈一月，外圈十二月 · 转动选日，轻点回看'):'还没有留下经历'}</p>
      ${term?`${evidencePanel(evidence)}<h3 class="sm-caption">相关经历 · ${total} 则</h3>`:`<div class="sm-month-tabs"><button data-mode="digest" aria-pressed="${ringMode==='digest'}">月摘</button><button data-mode="events" aria-pressed="${ringMode==='events'}">经历 · ${total} 则</button></div>`}
      ${!term&&ringMode==='digest'?digestFor(hits):(journalPage?hits:hits.slice((page-1)*20,page*20)).map(card).join('')||'<p class="sm-hint">暂无相关经历</p>'}
      ${term||ringMode==='events'?pages206(total):''}`;
  }
  function showDay(date){keepRing('daily',document.activeElement);slide(()=>{navigate('daily',date);window.scrollTo(0,0)},'next');}
  function showThread(t){term=t;page=1;factPage=1;pendingTrail=null;
    if(data.days){if(tab==='rings')render();else quietNavigate('rings',selected);return;}
    const match=data.events.filter(e=>e.kind==='summaries'&&e.text.toLowerCase().includes(term.toLowerCase())).map(e=>e.date).sort().at(-1);const date=match||selected;if(tab==='rings'&&selected===date)render();else quietNavigate('rings',date);}
