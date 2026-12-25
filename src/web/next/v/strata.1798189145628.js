/* Read-only journal prototype: source dates are never replaced by mining timestamps. */
window.Strata = (() => {
  'use strict';
  let data, loading, root, selected, month, tab='daily', category=null, query='', page=1, conversationDate=null, archivePaused=false;
  let calMode='week', facet='', focusTime='', term='';
  let memory=null, memoryKey=null, generation=0, dataController=null;
  const boundRoots=new WeakSet();
  const shell=()=>window.MemoryShell;
  let routeSignal;
  const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(new Date(value+'T12:00:00').getTime())&&new Date(value+'T12:00:00').getDate()===Number(value.slice(8));
  const emptyData=label=>({label:label||'',events:[],features:[],rules:[],notebooks:[],notes:[],dreams:[],conversations:[]});
  function normalise(value, label){
    const next={...emptyData(label),...(value&&typeof value==='object'?value:{})};
    for(const key of ['events','features','rules','notebooks','notes','dreams','conversations'])if(!Array.isArray(next[key]))next[key]=[];
    next.features=next.features.map(f=>({...f,date:f.date||'',kind:'features',category:f.category==='habbit'?'habit':f.category})).sort((a,b)=>b.date.localeCompare(a.date));
    next.anchors=next.events.filter(e=>e.eventAnchor||e.retainAnchor);
    // 特征支持度优先，避免直接推荐原文最高频的口头词。
    const words=next.features.map(f=>({text:f.text.toLowerCase(),weight:Number(f.importance)||1}));
    next.topics=Object.keys(next.termDays||{}).map(t=>{
      const word=t.toLowerCase(),score=words.reduce((n,f)=>n+(f.text.includes(word)?f.weight:0),0);
      return {t,score:score*Math.min(t.length,5)/Math.sqrt(Object.keys(next.termDays[t]).length)};
    }).sort((a,b)=>b.score-a.score).map(x=>x.t);
    next.label=label||next.label||'';
    return next;
  }
  const fmt=d=>d?`${Number(d.slice(5,7))} 月 ${Number(d.slice(8))} 日`:'';
  const dateKey=(y,m,d)=>`${y}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
  const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
  const count=k=>data.counts?.[k]??(k==='conversations'?data.conversations.reduce((n,d)=>n+d.count,0):k==='summaries'?data.events.filter(e=>e.kind===k).length:data[k].length);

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
function mountScratch(el, data) {
  const prizes = [
    ['灰','两段回声',52,'寻找跨日期的两段相关记忆。'],
    ['蓝','写给你的一封信',23,'选取最近有摘要的一天，用那天的记忆写信。'],
    ['粉','久未提起',14,'重温超过 30 天没有提起的旧事。'],
    ['银','未完待续',8,'核查尚未完成的约定。'],
    ['金','记忆专题',3,'围绕近期主题梳理时间线。']
  ];
  const key = MemoryStore.keys(memory.id).scratch;
  let blank = false, serial = 0;
  try { blank = MemoryStore.session.getItem(key) === '1'; } catch {}
  const pick = weights => {
    let r = Math.random() * weights.reduce((a,b) => a+b,0);
    return weights.findIndex(w => (r -= w) < 0);
  };
  const stone = i => `<svg class="sc-stone sc-c${i}" viewBox="0 0 40 40" aria-hidden="true"><path fill="currentColor" stroke="var(--ink-2)" stroke-width="1.2" d="M4 31Q5 19 15 17Q30 13 36 30Q35 36 20 36Q4 36 4 31Z"/><path d="M10 27q2-5 7-5M20 18v-7m0 5q-8 0-8-5 6 0 8 5m0-2q6-6 9-3-2 4-9 3" fill="none" stroke="var(--ink)" stroke-width="1.7" stroke-linecap="round"/><path fill="currentColor" stroke="var(--ink-2)" d="M20 5C24-2 30 6 24 8C29 13 21 15 20 10C15 15 11 9 16 7C11 3 18 0 20 5Z"/></svg>`;
  el.innerHTML = `<section class="sc-ticket"><div class="sc-head"><strong>开花石 · 刮刮乐</strong><span>静态原型</span></div>
    <div class="sc-board"><div class="sc-grid" aria-hidden="true"></div><canvas width="700" height="440" aria-hidden="true"></canvas></div>
    <div class="sc-actions"><span></span><button type="button">直接揭晓</button></div>
    <div class="sc-result" aria-live="polite"></div>
    <details><summary>玩法与五色奖励</summary>刮开 58% 自动揭晓。每张 20 格，可能出现 0～5 颗不同颜色的开花石。空票后下一张至少一颗。${prizes.map(([name,title,,desc],i)=>`<div class="sc-rule">${stone(i)}<span>${name} · ${title}<br>${desc}</span></div>`).join('')}</details>
    <div class="sc-note">仅模拟抽票与结算，随票回忆取自本地快照，未接入 AI 奖励及自定义奖励，不写回线程。</div></section>`;
  const get = s => el.querySelector('.sc-ticket '+s);
  const canvas = get('canvas'), grid = get('.sc-grid'), result = get('.sc-result'), status = get('.sc-actions span'), button = get('button');
  const ctx = canvas.getContext('2d',{willReadFrequently:true});
  let wins, revealed, pen, last, frame;
  function deal() {
    revealed = false; serial++; pen = null;
    const count = pick([blank ? 0 : 280,470,180,55,13,2]);
    const weights = prizes.map(p=>p[2]), slots = Array.from({length:20},(_,i)=>i);
    const cells = Array.from({length:20},()=> '△◇○☆□♧☾♢⊙♤'[Math.floor(Math.random()*10)]);
    wins = [];
    for (let n=0;n<count;n++) {
      const i = pick(weights); weights[i]=0; wins.push(i);
      cells[slots.splice(Math.floor(Math.random()*slots.length),1)[0]] = stone(i);
    }
    grid.innerHTML = cells.map(c=>`<span>${c}</span>`).join('');
    result.textContent = ''; button.textContent = '直接揭晓';
    status.textContent = `第 ${serial} 张 · ${blank ? '本张保底' : '刮开找开花石'}`;
    canvas.hidden = false;
    ctx.globalCompositeOperation = 'source-over';
    const theme = getComputedStyle(canvas);
    ctx.fillStyle = theme.borderTopColor; ctx.fillRect(0,0,700,440);
    ctx.fillStyle = theme.color; ctx.globalAlpha = .14;
    for(let y=0;y<440;y+=20) for(let x=(y%40?10:0);x<700;x+=20) ctx.fillRect(x,y,3,3);
    ctx.globalAlpha = 1; ctx.font = '30px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('在这里刮一刮',350,230);
    ctx.globalCompositeOperation = 'destination-out'; ctx.lineWidth = 94; ctx.lineCap = 'round';
  }
  function reveal() {
    if(revealed) return;
    revealed = true; pen = null; cancelAnimationFrame(frame); frame = 0;
    canvas.hidden = true; blank = !wins.length;
    try { MemoryStore.session.setItem(key,blank?'1':'0'); } catch {}
    status.textContent = `第 ${serial} 张 · ${wins.length} 颗开花石`;
    button.textContent = '下一张';
    result.innerHTML = blank ? '这张没有开花石，下一张保底。' : wins.map(i=>`<div class="sc-rule">${stone(i)}${prizes[i][0]}色 · ${prizes[i][1]}（模拟）</div>`).join('');
    if(!blank){
      const options=data.topics.slice(0,30).map(t=>({t,rows:data.events.filter(e=>e.kind==='summaries'&&e.text.toLowerCase().includes(t.toLowerCase()))})).filter(o=>o.rows.length>1&&o.rows[0].date!==o.rows.at(-1).date);
      const picked=options[Math.floor(Math.random()*options.length)];
      if(picked){
        const {t,rows}=picked;
        result.insertAdjacentHTML('beforeend',`<h3 class="sm-caption">随票翻看 · ${esc(t)}</h3>${[rows[0],rows.at(-1)].map(card).join('')}<button class="sm-link" data-thread="${esc(t)}">看这条脉络 ›</button>`);
      }
    }
  }
  function rub(e) {
    if(revealed || pen!==e.pointerId) return;
    const r = canvas.getBoundingClientRect();
    const p = [(e.clientX-r.left)*700/r.width,(e.clientY-r.top)*440/r.height];
    ctx.beginPath(); ctx.moveTo(...(last || [p[0]-.1,p[1]])); ctx.lineTo(...p); ctx.stroke(); last=p;
    if(!frame) frame = requestAnimationFrame(()=>{
      frame=0;
      const pixels=ctx.getImageData(0,0,700,440).data;
      let clear=0;
      for(let y=5;y<440;y+=10) for(let x=5;x<700;x+=10) if(pixels[4*(700*y+x)+3]<40) clear++;
      const pct=Math.round(clear*100/3080);
      if(pct>=58) reveal(); else status.textContent=`已刮 ${pct}% · 58% 揭晓`;
    });
  }
  canvas.onpointerdown = e=>{
    if(e.button!==0 || pen!==null) return;
    pen=e.pointerId; last=null; canvas.setPointerCapture(pen); rub(e);
  };
  canvas.onpointermove = rub;
  canvas.onlostpointercapture = e=>{if(e.pointerId===pen) pen=null;};
  button.onclick = ()=>revealed ? deal() : reveal();
  deal();
}

// 仅保留当前库内的一次往返。查询词和摘要不写入地址栏。
let factPage=1,dayFocus=null;
let ringOrigin=null,restoreDial='',featureOrigin=null,pendingTrail=null;
function forgetTrail(){factPage=1;dayFocus=null;ringOrigin=null;featureOrigin=null;restoreDial='';pendingTrail=null;}
function keepRing(target,button){
  if(tab!=='rings')return;
  const buttons=[...root.querySelectorAll('.st-content button')];
  ringOrigin={target,selected,term,page,factPage,ringMode,y:window.scrollY,focus:buttons.indexOf(button),
    dial:root.querySelector('.dial-day')?.dataset.chosen||'',expanded:!!root.querySelector('[data-evidence][open]'),
    scrolls:[...root.querySelectorAll('[data-evidence]>div,[data-evidence]>ul')].map(n=>n.scrollTop)};
}
function trailRoute(sub){
  if(ringOrigin&&sub==='rings'){
    const saved=ringOrigin;ringOrigin=null;
    selected=saved.selected;month=selected.slice(0,7);term=saved.term;page=saved.page;factPage=saved.factPage||1;ringMode=saved.ringMode;restoreDial=saved.dial;
    return saved;
  }
  if(ringOrigin&&sub!==ringOrigin.target)forgetTrail();
  if(featureOrigin&&sub==='features'){
    const saved=featureOrigin;featureOrigin=null;
    query=saved.query;page=saved.page;facet=saved.facet;
    return saved;
  }
  if(sub!=='rings'&&!ringOrigin)featureOrigin=null;
}
function restoreTrail(saved){
  if(!saved)return;
  const content=root.querySelector('.st-content');
  if(!content||category==='features'&&recordPage?.phase==='loading'){pendingTrail=saved;return;}
  pendingTrail=null;
  if(saved.expanded)content.querySelector('[data-evidence]')?.setAttribute('open','');
  requestAnimationFrame(()=>{
    if(!content.isConnected)return;
    content.querySelectorAll('[data-evidence]>div,[data-evidence]>ul').forEach((n,i)=>n.scrollTop=saved.scrolls?.[i]||0);
    content.querySelectorAll('button')[saved.focus]?.focus({preventScroll:true});
    window.scrollTo(0,saved.y);
  });
}
function trailButton(){
  const back=tab==='rings'?featureOrigin:ringOrigin;
  if(!back)return;
  const button=document.createElement('button');button.className='st-back';button.dataset.trailBack='';
  button.textContent=tab==='rings'?'‹ 返回特征':'‹ 返回星轨脉络';
  button.onclick=()=>navigate(tab==='rings'?'features':'rings',back.selected);
  root.querySelector('.st-content').prepend(button);
}
function chooseFeatureTerm(button){
  const text=button.closest('article').querySelector('.sm-body').textContent;
  const dialog=summaryDialog('沿特征看脉络','查找');
  const panel=dialog.querySelector('section');
  panel.innerHTML=`<p>${esc(text)}</p><label class="st-search"><span>原词</span><input aria-label="特征中的词" maxlength="160" type="search"></label>`;
  const input=panel.querySelector('input');input.value=query&&text.toLowerCase().includes(query.toLowerCase())?query:text.slice(0,160);input.focus();input.select();
  dialog.querySelector('[data-save]').onclick=()=>{
    const value=input.value.trim();
    if(!value||!text.toLowerCase().includes(value.toLowerCase())){dialog.querySelector('[role=alert]').textContent='请输入这条特征中出现的词。';return}
    dialog.close();button.dataset.thread=value;button.click();delete button.dataset.thread;
  };
  input.onkeydown=ev=>{if(ev.key==='Enter'&&!ev.isComposing)dialog.querySelector('[data-save]').click()};
}
function evidencePanel({facts,days,factsTotal}){
  const total=factsTotal??facts.length;
  const list=facts.map(f=>`<li><small>${esc(f.date||'日期未记录')} · ${esc(facets[f.category]||'特征')}</small><p>${esc(f.text)}</p></li>`).join('');
  const dates=days.map(d=>`<button class="sm-link" data-source="${esc(d.date)}" data-evidence-day ${d.available?'':'disabled'}>${esc(d.date)} · ${d.count} ${data.days?'条':'次'}${d.available?' ›':' · 缺少原文'}</button>`).join('');
  return `<details class="sm-sheet evidence" data-evidence><summary>查看素材 · ${total} 条特征 · ${days.length} 天原文</summary>
    <p class="sm-hint">按字面查找，不代表特征由这些经历推断。原文次数来自用户发言中的字面匹配。</p>
    ${total>20&&data.days?`<div class="ex-pages"><button data-fact-page="${factPage-1}" ${factPage<=1?'disabled':''}>上一页</button><small>特征 ${factPage} / ${Math.ceil(total/20)}</small><button data-fact-page="${factPage+1}" ${factPage*20>=total?'disabled':''}>下一页</button></div>`:''}
    ${list?`<ul>${list}</ul>`:'<p>没有同词特征。</p>'}
    ${dates?`<div>${dates}</div>`:'<p>没有匹配的用户原文。</p>'}</details>`;
}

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

  // 本机设置只按记忆体和笔记本 ID 叠加，不改源档案。
  const prefKey=id=>MemoryStore.keys(memory.id).covers+encodeURIComponent(id);
  const coverNames=['远山','新叶','拱门','经纬','星夜','海浪','花枝','纸飞机'];
  const photoOK=v=>typeof v==='string'&&/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(v);
  const coverPresets=['preset:mist','preset:forest','preset:amber','preset:berry','preset:night'];
  function bookPrefs(b){
    if(b.kind!=='standard'||b.baseName!==undefined)return;
    if(window.MemoryHTTPRoutes&&!b.dream206){
      const design=coverPresets.indexOf(b.coverPath);
      b.pattern=design<0?undefined:design;
      b.photo=b.visibility==='visible'?bookPort(window.MemoryHTTPRoutes).cover(memory.id,b.id,b.coverPath):null;
      return;
    }
    b.baseName=b.name;b.baseArchive=!!b.isArchived;
    try{
      const x=JSON.parse(MemoryStore.getItem(prefKey(b.id))||'null');if(!x)return;
      if(typeof x.name==='string'&&x.name.trim())b.name=x.name;
      if(typeof x.archive==='boolean')b.isArchived=x.archive;
      if(Number.isInteger(x.pattern)&&coverNames[x.pattern])b.pattern=x.pattern;
      if(photoOK(x.photo))b.photo=x.photo;
    }catch{/* 存储不可用时仍可浏览快照。 */}
  }
  function defaultPattern(b){if(b.dream206)return -1;return /旅行|旅途/.test(b.baseName??b.name)?0:[...String(b.id)].reduce((n,c)=>(n*31+c.codePointAt(0))>>>0,0)%4;}
  function bookSettings(el,b,books,done,save){
    const key=save?null:prefKey(b.id),q=s=>el.querySelector(s),pending={...b};
    let raw,source=null,ticket=0,crop=null,checking=false;
    el.querySelector('.b191').insertAdjacentHTML('beforeend',`<form class="book-settings" autocomplete="off">
      <div class="book-hero"><div data-preview-cover></div><div><label>笔记本名称<input name="name" maxlength="120" required value="${esc(b.name)}"></label><small>${b.count||0} 篇${b.isDefault?' · 默认本':''}</small></div></div>
      <div class="book-section"><div class="book-split"><strong>封面</strong><button type="button" data-default>恢复默认</button></div>
        <div class="book-designs">${(save?coverNames.slice(0,5):coverNames).map((name,i)=>`<button type="button" data-design="${i}" aria-label="${name}" title="${name}">${cover({...b,pattern:i,photo:null})}</button>`).join('')}</div>
        <button type="button" data-upload>＋ 从相册选择图片</button><input type="file" accept="image/jpeg,image/png,image/webp" hidden>
        <div data-crop hidden><small>拖动封面调整位置，滑动下方调整大小</small><input type="range" min="1" max="3" step="0.05" value="1" aria-label="封面缩放"></div>
      </div>
      <label class="book-section book-split"><span>归档笔记本<small>从记忆首页收起，可在书架的「已归档」中查看或恢复。</small></span><input type="checkbox" role="switch" name="archive" ${b.isArchived?'checked':''}></label>
      <small>${save?'名称、归档与封面保存到记忆库。封面图片独立上传，取消设置不会删除已上传的图片。':'仅保存在当前浏览器，不修改正式记忆库。'}</small><p role="alert"></p>
      <button type="submit" data-apply>保存设置</button></form>`);
    const form=q('.book-settings'),file=q('[type=file]'),range=q('[type=range]'),preview=q('[data-preview-cover]'),submit=q('[data-apply]');
    const message=text=>q('[role=alert]').textContent=text;
    if(!save)try{raw=MemoryStore.getItem(key)}catch{message('浏览器存储不可用，无法保存。');submit.disabled=true;return;}
    function display(){
      preview.innerHTML=cover(pending);
      for(const button of form.querySelectorAll('[data-design]'))button.setAttribute('aria-pressed',!pending.photo&&+button.dataset.design===(pending.pattern??defaultPattern(b)));
    }
    function choose(pattern){ticket++;source=null;submit.disabled=false;message('');q('[data-crop]').hidden=true;pending.pattern=pattern;pending.photo=null;display();}
    display();
    q('[data-default]').onclick=()=>choose(undefined);
    for(const button of form.querySelectorAll('[data-design]'))button.onclick=()=>choose(+button.dataset.design);
    q('[data-upload]').onclick=()=>file.click();
    let x=0,y=0,drag=null;
    const canvas=document.createElement('canvas');canvas.width=360;canvas.height=480;
    function paint(){
      if(!source||checking)return;
      crop=null;
      const scale=Math.max(360/source.width,480/source.height)*Number(range.value),w=source.width*scale,h=source.height*scale;
      x=Math.max((360-w)/2,Math.min((w-360)/2,x));y=Math.max((480-h)/2,Math.min((h-480)/2,y));
      const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,360,480);ctx.drawImage(source,(360-w)/2+x,(480-h)/2+y,w,h);
    }
    range.oninput=paint;
    canvas.onpointerdown=e=>{if(e.isPrimary){canvas.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,x,y];}};
    canvas.onpointermove=e=>{if(drag&&canvas.hasPointerCapture(e.pointerId)){const s=360/canvas.clientWidth;x=drag[2]+(e.clientX-drag[0])*s;y=drag[3]+(e.clientY-drag[1])*s;paint();}};
    canvas.onlostpointercapture=()=>{drag=null;};
    file.onchange=async()=>{
      const f=file.files[0];file.value='';if(!f)return;
      if(!['image/png','image/jpeg','image/webp'].includes(f.type)||!f.size||f.size>12*1024*1024)return message('请选择不超过 12 MB 的 JPG、PNG 或 WebP 图片。');
      const seq=++ticket,url=URL.createObjectURL(f);submit.disabled=true;message('');
      try{
        const img=new Image();img.src=url;await img.decode();if(seq!==ticket||!form.isConnected)return;
        if(img.naturalWidth*img.naturalHeight>50000000)throw Error();
        source=img;x=y=0;range.value='1';q('[data-crop]').hidden=false;
        preview.replaceChildren(canvas);paint();for(const btn of form.querySelectorAll('[data-design]'))btn.setAttribute('aria-pressed','false');
      }catch{if(seq===ticket)message('无法读取图片，请换一张较小的图片。');}
      finally{URL.revokeObjectURL(url);if(seq===ticket)submit.disabled=false;}
    };
    form.onsubmit=async e=>{
      e.preventDefault();e.stopPropagation();if(submit.disabled||!form.isConnected||(!save&&key!==prefKey(b.id)))return;
      const name=form.elements.namedItem('name').value.trim(),archive=form.elements.namedItem('archive').checked;
      if(!name)return message('请填写笔记本名称。');
      if(books.some(other=>other!==b&&other.name?.trim().normalize().toLowerCase()===name.normalize().toLowerCase()))return message('已有同名笔记本，请换个名字。');
      if(save){
        if(archive&&b.isDefault)return message('默认本不能归档，请先更改默认本。');
        if(!checking&&archive&&!b.isArchived&&!confirm(`归档「${b.name}」后将从首页收起，恢复前不能写入。继续吗？`))return;
        const change={};
        if(name!==b.name)change.name=name;
        if(archive!==b.isArchived)change.archived=archive;
        const path=coverPresets[pending.pattern]||'';
        if(!source&&!pending.photo&&path!==(b.coverPath||''))change.coverPath=path;
        if(source||Object.keys(change).length){
          message('正在核对…');submit.disabled=true;form.inert=true;
          if(source&&!crop){
            crop=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.86));
            if(!form.isConnected)return;
            if(!crop){submit.disabled=form.inert=false;return message('封面编码失败。')}
          }
          const result=await save(change,source?crop:null);if(result.stale||!form.isConnected)return;
          form.inert=false;
          submit.disabled=false;
          if(result.error){
            if(result.verify){checking=true;for(const field of form.querySelectorAll('button:not([type=submit]),input'))field.disabled=true;submit.textContent='重新核对'}
            return message(result.error);
          }
        }
        return done('设置已核对。');
      }
      try{
        if(MemoryStore.getItem(key)!==raw)return message('其他页面已经修改设置，请刷新后重试。');
        const photo=source?canvas.toDataURL('image/jpeg',.86):pending.photo;
        if(source&&!photoOK(photo))throw Error();
        const pattern=pending.pattern;
        if(name===b.baseName&&archive===b.baseArchive&&!photo&&pattern===undefined)MemoryStore.removeItem(key);
        else MemoryStore.setItem(key,JSON.stringify({name,archive,pattern,photo}));
        Object.assign(b,{name,isArchived:archive,pattern,photo});
      }catch{return message('浏览器存储空间不足或不可用，设置未保存。');}
      done();
    };
  }
  function cover(book){
    if(photoOK(book?.photo)||(window.MemoryHTTPRoutes&&book?.photo&&book.photo===bookPort(window.MemoryHTTPRoutes).cover(memory.id,book.id,book.coverPath)))return `<span class="lib-cover" aria-hidden="true"><img src="${esc(book.photo)}" alt=""></span>`;
    const dream=!book||(book.dream206&&book.pattern==null),seed=dream?0:[...String(book.id)].reduce((n,c)=>(n*31+c.codePointAt(0))>>>0,0);
    const patterns=[
      '<circle cx="43" cy="35" r="12"/><path d="M2 75 24 47 38 61 54 41 80 73M1 82 24 54 35 66M12 81 54 48 80 80"/>',
      '<path d="M18 85Q51 58 42 21M39 62Q13 61 17 33Q35 36 39 62M43 50Q43 24 65 23Q65 42 43 50M29 75Q48 53 64 68Q47 82 29 75Z"/>',
      '<path d="M14 79V48a26 26 0 0 1 52 0v31ZM22 79V48a18 18 0 1 1 36 0v31M30 79V48a10 10 0 1 1 20 0v31"/><circle cx="40" cy="63" r="5"/>',
      '<circle cx="41" cy="50" r="25"/><ellipse cx="41" cy="50" rx="14" ry="25"/><path d="M16 50h50M20 37q21 9 42 0M20 63q21-9 42 0M41 25v50"/>',
      '<path d="M45 22A21 21 0 1 0 57 55A22 22 0 0 1 45 22ZM54 22v15m-6-8h12M25 62v10m-5-5h10M16 37h4m-2-2v4"/>',
      '<circle cx="43" cy="34" r="12"/><path d="M0 51Q13 45 26 51T52 51T78 51M0 59Q13 53 26 59T52 59T78 59M0 67Q13 61 26 67T52 67T78 67M0 75Q13 69 26 75T52 75T78 75"/>',
      '<path d="M35 86Q31 56 45 41M36 68Q22 65 19 51Q34 54 36 68M39 58Q56 58 60 44Q46 43 39 58M44 41Q24 47 27 31Q9 15 37 24Q44 4 49 24Q70 19 58 35Q62 46 44 41Z"/><circle cx="43" cy="32" r="4"/>',
      '<path d="M11 45 65 22 48 74 33 56 23 66 24 51ZM24 51 65 22 33 56M14 69l-7 6m19-1-8 8"/>'
    ];
    const art=dream?'<path d="M57 53A19 19 0 0 1 35 29a19 19 0 1 0 22 24M53 20v12m-6-6h12M22 71h38m-30 5h22"/>':patterns[book.pattern??defaultPattern(book)];
    return `<span class="lib-cover${dream?' lib-night':''}" aria-hidden="true" style="--wash:${12+seed%14}%"><svg viewBox="0 0 76 100" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round">${art}</svg></span>`;
  }

// 模拟与正式数据共用这一组意图；摘要操作只用局部反馈，不重绘整页。
let summarySession;
function refreshSummaryRows(){
  data.events=summarySession.rows();
  data.anchors=data.events.filter(e=>e.kind==='summaries'&&(e.eventAnchor||e.retainAnchor));
  if(data.counts)data.counts.anchors=data.anchors.length;
  digestIndex.delete(data);
}
function summaryFlags(e){return window.SummaryCard.flags(e)}
function summaryView(total,shown,nav,option){
  const entries=shown.map(e=>window.SummaryCard.card(e,{remote:summarySession.remote,trace:row=>trace(row.date,row.time)})).join('');
  return `<section class="st-list ex-list"><div class="ex-title"><button type="button" data-back>‹ 记忆</button><h2>${labels[category]}</h2><span data-record-total>${total==null?'':total+' 则'}</span></div>
    <p class="sm-hint">${summarySession.readOnly?esc(summarySession.error||'当前只读，摘要与锚点写入未接入。'):summarySession.remote?'改文或改重要度后保留人工稿。隐藏不删除锚点，已设锚点不代表已注入。':'快照模拟 · 仅保存在此浏览器。隐藏不删除锚点，已设锚点不代表已注入。'}</p>
    <div class="ex-controls"><input id="st-search" type="search" aria-label="搜索经历" placeholder="搜索经历或核心词" value="${esc(query)}"><select data-filter="score" aria-label="重要度">${option('','重要度',filters.score)}${[5,4,3,2,1].map(n=>option(String(n),'重要度 '+n,filters.score)).join('')}</select></div>
    <div class="ex-controls"><input aria-label="日期" type="date" data-filter="date" value="${esc(filters.date)}"><select data-filter="state" aria-label="筛选状态">${[['','全部状态'],['hidden','已隐藏'],['event','事件锚点'],['retain','原文锚点']].map(([v,l])=>option(v,l,filters.state)).join('')}</select><button type="button" data-sort>${filters.order==='asc'?'最早':'最新'}</button><button type="button" data-clear-ex>清空</button></div>
    <div data-record-results><div class="ex-status">${nav}</div><div class="st-list-items">${recordStatus()||entries||'<p class="st-empty">没有符合条件的经历</p>'}</div>${nav}</div></section>`;
}
function bindSummaryView(el,go){
  const session=summarySession,signal=routeSignal;
  const findRow=id=>(recordPage?.rows??data.events).find(e=>e.kind==='summaries'&&String(e.id)===String(id));
  function rowMatches(row){
    if(category==='anchors')return !!(row.eventAnchor||row.retainAnchor);
    const state=filters.state;
    if(state==='event'&&!row.eventAnchor)return false;
    if(state==='retain'&&!row.retainAnchor)return false;
    if(state&&!['event','retain'].includes(state)&&row.summaryMode!==state)return false;
    if(filters.score&&String(row.importance)!==String(filters.score))return false;
    if(filters.date&&row.date!==filters.date)return false;
    const needle=query.trim().toLowerCase();
    return !needle||[row.text,row.coarseSummary,...(row.coreTerms||[])].join(' ').toLowerCase().includes(needle);
  }
  function removeFromView(row){
    const item=[...el.querySelectorAll('.st-list-item[data-ex-id]')].find(n=>n.dataset.exId===String(row.id));if(item)item.remove();
    if(recordPage?.rows){
      const index=recordPage.rows.indexOf(row);if(index>=0)recordPage.rows.splice(index,1);
      recordPage.total=Math.max(0,recordPage.total-1);
      const total=el.parentElement?.querySelector('[data-record-total]')||el.querySelector('[data-record-total]');if(total)total.textContent=recordPage.total+' 则';
    }else{
      const total=el.querySelector('[data-record-total]');if(total)total.textContent=experienceRows().length+' 则';
    }
  }
  window.SummaryCard.bind(el,{
    session,signal,findRow,rowMatches,removeFromView,
    isActive:()=>session===summarySession,
    openRetain:(row,save)=>openRetainView(row,save),
    onCalendar:result=>{if(result.calendar){data.anchorCounts=result.calendar.anchorCounts;if(data.counts)data.counts.anchors=result.calendar.anchorCounts?.total||0}},
    onMutated:()=>{journal?.clearCache?.();recordFlow?.clearCache?.()},
    onSnapshotRefresh:()=>refreshSummaryRows(),
    onChange:(t,ev)=>{
      if(t.matches('.ex-pages input')){go(+t.value);return true}
      if(t.dataset.filter){filters[t.dataset.filter]=t.value;page=1;render();return true}
      return false;
    },
    onClick:(b,ev)=>{
      if(b.dataset.step){go(page+Number(b.dataset.step));return true}
      if(b.hasAttribute('data-sort')){filters.order=filters.order==='asc'?'desc':'asc';page=1;render();return true}
      if(b.hasAttribute('data-clear-ex')){query='';resetFilters();render();return true}
      return false;
    },
    onKeydown:ev=>{if(ev.key==='Enter'&&ev.target.matches('.ex-pages input'))go(+ev.target.value)}
  });
}
function summaryFailure(message){window.SummaryCard.failure(message,routeSignal)}
function summaryDialog(title,action){return window.SummaryCard.dialog(title,action,routeSignal)}
// 按条选择，不以时间边界推算中间消息。旧版范围只展示，不自动迁移。
async function openRetainView(e,save){
  const picker=MemoryExperienceService.picker(memory,e);
  if(summarySession.remote)return window.SummaryRetain.openFormal(e,{memory,session:summarySession,dates:[...new Set([...data.conversations.map(day=>day.date),e.date])].sort(),conversationLabel,save,signal:routeSignal});
  const d=summaryDialog('原文锚点','预览选择'),controller=new AbortController();
  const $=s=>d.querySelector(s),submit=$('[data-save]'),error=$('[role=alert]');
  d.addEventListener('close',()=>controller.abort(),{once:true});
  const panel=$('section');panel.className='ex191-picker';
  panel.innerHTML=`<p class="ex191-meta">${esc(e.date)} · 只保留实际勾选的消息，不自动补齐间隔。</p>
    <div class="ex191-tools">${e.retainAnchor?'<button data-remove>解除原文锚点</button>':''}<span></span></div>
    <div class="ex191-messages">正在读取当天对话…</div><div class="ex191-pages"><button data-prev>上一页</button><span></span><button data-next>下一页</button></div>`;
  const list=$('.ex191-messages'),tools=$('.ex191-tools'),pages=$('.ex191-pages');
  const ids=[String(e.id)];let pageIndex=0,preview=false,rows=[];
  const size=20;
  submit.disabled=true;pages.hidden=true;
  if(e.retainAnchor){
    if(!e.retainRefs?.length){
      const range=e.retainRange;
      $('.ex191-meta').textContent+=` 旧锚点：${range?`${range.startUtc} 至 ${range.endUtc}（不含）`:'无精确引用'}。重新确认会替换旧范围。`;
    }
    $('[data-remove]').onclick=()=>{
      if(confirm(`解除 ${e.date} ${e.time||''} 的原文锚点？事件锚点和原文不变。`))save({ids,action:'retain',on:false},d);
    };
  }
  function count(){
    const n=picker.present().length;submit.disabled=!n;
    tools.querySelector('span').textContent=`已选 ${n} 条`;
  }
  function paint(){
    const source=preview?picker.present():rows;
    const total=Math.ceil(source.length/size);
    pages.hidden=total<2;$('.ex191-pages span').textContent=`${pageIndex+1} / ${total}`;
    $('[data-prev]').disabled=!pageIndex;$('[data-next]').disabled=pageIndex+1>=total;
    list.innerHTML=source.slice(pageIndex*size,(pageIndex+1)*size).map(({row,ref})=>`<label>${preview?'':`<input type="checkbox" data-index="${ref.index}" ${picker.has(ref.index)?'checked':''}>`}<span><small>第 ${ref.index+1} 条 · ${esc(row.time)} · ${esc(conversationLabel(row))}</small>${esc(row.text)}</span></label>`).join('')||'当天没有对话。';
    list.scrollTop=0;count();
  }
  $('[data-prev]').onclick=()=>{pageIndex--;paint();};$('[data-next]').onclick=()=>{pageIndex++;paint();};
  list.onchange=ev=>{picker.toggle(Number(ev.target.dataset.index),ev.target.checked);count();};
  submit.onclick=async()=>{
    if(!preview){
      preview=true;pageIndex=0;submit.textContent='确认保存';
      const back=document.createElement('button');back.textContent='修改选择';tools.prepend(back);
      back.onclick=()=>{preview=false;pageIndex=0;back.remove();submit.textContent='预览选择';paint();};
      paint();return;
    }
    submit.disabled=true;panel.inert=true;
    try{
      const refs=await picker.verify(controller.signal);
      if(d.open)save({ids,action:'retain',on:true,refs},d);
    }catch{error.textContent='无法核对原文，请关闭后重新选择。';}
    finally{panel.inert=false;}
  };
  if(!data.conversations.some(day=>day.date===e.date)){list.textContent='当天没有对话。';return;}
  try{rows=await picker.load(controller.signal);if(d.open)paint();}
  catch{list.textContent='无法核对当天原文。请检查连接和旧引用，关闭后重试。';}
}


  const historySize=20;
  let pendingVerification=false,recordFlow,recordPage,recordOwner,recordPagePaused=false;
  function disposeRecordPage(){
    pendingVerification=false;
    if(recordFlow)recordPagePaused=true;
    recordFlow?.dispose();
    recordFlow=recordPage=recordOwner=null;
  }
  function applyRecordResult(result){
    recordPage=result;
    if(result.phase==='ready'){page=result.page;pendingVerification=false;}
    // 仅替换结果和计数，响应不能抢走搜索框焦点或中断输入法。
    const host=root.querySelector('[data-record-results]');
    if(!host)return;
    const template=document.createElement('template');
    template.innerHTML=list();
    for(const selector of ['[data-record-total]','[data-record-results]']){
      root.querySelector(selector).replaceChildren(...template.content.querySelector(selector).childNodes);
    }
    if(category!=='features')attachExperiences(root.querySelector('.ex-list'));
    else if(pendingTrail)restoreTrail(pendingTrail);
  }
  function syncRecordPage(readPage){
    if(recordOwner!==data||!['summaries','anchors','features'].includes(category))disposeRecordPage();
    recordPagePaused=false;
    if(!readPage||!['summaries','anchors','features'].includes(category))return;
    if(!recordFlow)root.addEventListener('click',retryRecordPage);
    recordOwner=data;
    recordFlow??=createRecordPageWorkflow(memory,readPage,applyRecordResult);
    recordPage=recordFlow.load({...filters,category,page,search:query,facet});
  }
  function retryRecordPage(event){
    if(recordFlow&&event.target.closest('[data-record-retry]')){recordFlow.dispose();render();}
  }
  function recordStatus(){
    if(recordPage?.phase==='loading')return '<p class="st-empty" role="status">载入中…</p>';
    if(recordPage?.phase==='error')return `<p class="st-empty" role="alert">${pendingVerification?'已保存，但刷新失败，请重新核对。':'暂时无法载入。'}<button data-record-retry>重试</button></p>`;
    return '';
  }
  let filters={};
  function resetFilters(){filters={score:'',date:'',order:'desc',state:''};page=1;}
  function restoreExperiences(){
    recentIndex=0;bookTarget=null;facet='';resetFilters();
    summarySession=MemoryExperienceService.open(memory,data.events);
    refreshSummaryRows();
  }
  function experienceRows(){
    const q=query.trim().toLowerCase();
    const state=e=>!filters.state||(filters.state==='event'?e.eventAnchor:filters.state==='retain'?e.retainAnchor:e.summaryMode===filters.state);
    return (category==='anchors'?data.anchors:data.events).filter(e=>e.kind==='summaries'&&state(e)&&(!filters.score||String(e.importance)===filters.score)&&(!filters.date||e.date===filters.date)&&(!q||[e.text,e.coarseSummary,...(e.coreTerms||[])].join(' ').toLowerCase().includes(q))).sort((a,b)=>(filters.order==='asc'?1:-1)*(a.date.localeCompare(b.date)||(a.time||'').localeCompare(b.time||'')));
  }
  function experiencePage(){
    const rows=recordPage?.rows??experienceRows();
    const total=recordPage?.totalPages??Math.max(1,Math.ceil(rows.length/historySize));
    if(!recordPage){
      page=Math.min(page,total);
    }
    const shown=recordPage?rows:rows.slice((page-1)*historySize,page*historySize);
    const option=(v,l,sel)=>`<option value="${v}" ${v===sel?'selected':''}>${l}</option>`;
    const nav=`<div class="ex-pages"><button data-step="-1" ${page<=1?'disabled':''}>上一页</button><input aria-label="跳转页码" value="${page}" type="number" min="1" max="${total}" inputmode="numeric"><span>/ ${total}</span><button data-step="1" ${page>=total?'disabled':''}>下一页</button></div>`;
    return summaryView(recordPage?recordPage.total:rows.length,shown,total>1?nav:'',option);
  }
  function getExp(el){const id=el.closest('[data-ex-id]')?.dataset.exId;return (recordPage?.rows??data.events).find(e=>e.kind==='summaries'&&String(e.id)===id);}
  function attachExperiences(el){
    const go=n=>{
      const total=recordPage?.totalPages??Math.max(1,Math.ceil(experienceRows().length/historySize));
      page=Math.max(1,Math.min(total,Math.floor(n)||1));
      if(!recordFlow)return render();
      applyRecordResult(recordFlow.load({...filters,category,page,search:query,facet}));
      window.scrollTo(0,0);
    };
    return bindSummaryView(el,go);
  }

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

// 正式书架：绑定库与操作；写入后只能重新查询，不能用刷新重放提交。
function createBookWorkflow(id,port,live,replace,locks=new Set()){
  let pending=null,uploaded=null;
  const rejected=message=>({error:message});
  async function verify(){
    const {kind,key,revision,unknown,change}=pending;
    try{
      const page=await port.read(id);
      if(!live())return {stale:true};
      const row=(kind==='topic'?page.notebooks:page.notes).find(r=>r.id===key);
      replace(page);
      // 断连的新建没有可靠 ID；不能用同名、同文猜测是否提交。
      const confirmed=key&&row&&(kind==='note'?
        row.revision===revision&&row.visibility===change.visibility&&row.topicId===change.topicId&&
        (row.visibility==='sealed'||(row.text===change.body.trim()&&row.title===change.title.trim())):
        (!change.visibility||row.visibility===change.visibility)&&(!change.name||row.name===change.name)&&
        (change.archived===undefined||row.isArchived===change.archived)&&
        (change.coverPath===undefined||(row.coverPath||'')===change.coverPath));
      if(!confirmed)return {verify:true,error:unknown?'提交结果未知。请核对书架，不要重复提交。':'已保存，但最新版本与提交不一致。请核对书架。'};
      pending=null;return {key,kind};
    }catch{return {verify:true,error:unknown?'提交结果未知，请重新核对。':'已保存，但刷新失败，请重新核对。'}}
  }
  async function commit(intent){
    if(!live())return {stale:true};
    if(locks.has(id))return rejected('还有操作进行中，请稍候。');
    locks.add(id);
    try{
      if(pending)return await verify();
      const {kind,key}=intent;
      if(kind==='verify')return rejected('没有待核对的更改。');
      if(kind==='image'){
        const file=intent.file;
        if(!file?.size||file.size>20*1024*1024||!['image/jpeg','image/png','image/webp'].includes(file.type))return rejected('请选择不超过 20 MB 的 JPG、PNG 或 WebP 图片。');
        try{
          const result=await port.upload(id,key,file);
          if(!live())return {stale:true};
          if(!result?.markdown||!port.image(id,key,result.markdown.split('](').at(-1).slice(0,-1)))throw Error();
          return {markdown:result.markdown};
        }catch(e){return rejected(e.status<500?'图片未上传，请检查格式与大小。':'图片上传结果未知，正文未改动，请勿重复上传。')}
      }
      let change={...intent.change};
      if(kind==='topic'&&key){
        if(!intent.updatedAt)return rejected('缺少笔记本版本，请重开核对。');
        change.expectedUpdatedAt=intent.updatedAt;
        if(intent.cover){
          if(uploaded?.file!==intent.cover||uploaded.key!==key){
            try{
              const asset=await port.upload(id,key,intent.cover);
              if(!live())return {stale:true};
              const path='asset:'+asset.filename;
              if(asset.topicId!==key||!port.cover(id,key,path))throw Error();
              uploaded={key,file:intent.cover,path};
            }catch(e){return rejected(e.status<500?'封面上传失败，设置未提交。':'封面上传结果未知，设置未提交，请勿重复上传。')}
          }
          change.coverPath=uploaded.path;
        }
      }
      if(kind==='note'&&key){
        let current;
        try{current=await port.detail(id,key)}catch{return rejected('无法读取当前版本，尚未提交。')}
        if(!live())return {stale:true};
        if(current?.id!==key||current.topicId!==intent.topicId||!Number.isInteger(intent.revision)||current.revision!==intent.revision)return rejected('此篇已更新，尚未提交。请复制需要保留的草稿，再重开核对。');
        change={title:current.title,body:current.body,tags:current.tags,visibility:current.visibility,...change,topicId:current.topicId,expectedRevision:current.revision};
      }
      if(kind==='note'&&(!change.title?.trim()||!change.body?.trim()))return rejected('请填写标题和正文。');
      let result;
      try{
        result=await port.write(id,kind,key,change);
        if(!result?.id||(key&&result.id!==key))throw Error();
      }catch(e){
        if(e.status>=400&&e.status<500&&e.status!==408)return rejected(e.status===409?'版本冲突，请保留输入并重开核对。':'未保存，请检查权限、名称、归档状态与版本。');
        pending={kind,key,unknown:true,change,revision:intent.revision+1};
        return {verify:true,error:'提交结果未知，请重新核对，不要重复提交。'};
      }
      pending={kind,key:result.id,change,revision:kind==='note'?result.revision:null};
      return await verify();
    }finally{locks.delete(id)}
  }
  return {commit,image:(key,path)=>port.image(id,key,path)};
}

// 资源引用只解析当前主题下的单个图片文件，不接受任意路径。
function bookPort(routes){
  const part=encodeURIComponent;
  return {
    read:id=>routes.readSection(id,'notes'),
    cover(id,key,path){
      const name=/^asset:([\p{L}\p{N}-]+-[0-9a-f]{10}\.(?:png|jpg|webp))$/u.exec(path)?.[1];
      return name?routes.notebookAsset(id,key,name):null;
    },
    detail:(id,key)=>routes.notebook(id,'notebooks/entries/'+part(key)),
    write:(id,kind,key,change)=>routes.notebook(id,'notebooks/'+(kind==='note'?'entries':'topics')+(key?'/'+part(key):''),{
      method:key?'PATCH':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(change)
    }),
    upload:(id,key,file)=>routes.notebook(id,'notebooks/assets/'+part(key),{
      method:'POST',body:file,headers:{'Content-Type':file.type,'x-file-name':'image.'+({'image/png':'png','image/jpeg':'jpg','image/webp':'webp'})[file.type]}
    }),
    image(id,key,path){
      const name=/^\.\.\/assets\/([^\\/\s%?#]+\.(?:png|jpe?g|webp|gif|avif))$/i.exec(path)?.[1];
      return name?routes.notebookAsset(id,key,name):null;
    }
  };
}

const bookLocks=new Set();
function mountBooks(host){
  const el=document.createElement('div');host.replaceChildren(el);
  const notes=(data.notes||[]).filter(n=>!n.topicKind||n.topicKind==='standard');
  const topics=new Map((data.notebooks||[]).filter(t=>t.kind==='standard').map(t=>[String(t.id),t]));
  const topicOf=n=>String(n.topicId??'');
  for(const n of notes)if(!topics.has(topicOf(n)))topics.set(topicOf(n),{id:topicOf(n),name:n.topicName||'未分册'});
  const books=[...topics.values()], sealed=n=>n.visibility==='sealed'||topics.get(topicOf(n))?.visibility==='sealed';
  const online=window.MemoryHTTPRoutes,session=online?null:noteSession(memory),signal=routeSignal;
  const owner=data,live=()=>!signal.aborted&&el.isConnected&&owner===data;
  const port=online&&bookPort(online);
  if(online)books.forEach(bookPrefs);
  function replace(next){
    Object.assign(owner,next);
    if(journalPage)Object.assign(journalPage,next);
    notes.splice(0,notes.length,...next.notes.filter(n=>n.topicKind==='standard'));
    books.splice(0,books.length,...next.notebooks.filter(t=>t.kind==='standard'));
    topics.clear();for(const b of books){bookPrefs(b);topics.set(String(b.id),b)}
    book=book?topics.get(String(book.id)):null;
    active=active&&notes.find(n=>n.id===active.id);
  }
  let flow,busy=false,verification=null;
  const resetFlow=()=>{verification=null;flow=createBookWorkflow(memory.id,port,live,replace,bookLocks)};
  if(online)resetFlow();
  const draft=n=>sealed(n)?null:session?.current(n).draft;
  let editor,readY=0,listY=0;
  const title=n=>sealed(n)?'已封存笔记':draft(n)?.title||n.title||'未命名笔记';
  let view='shelf',book=null,active=null,term='',page=0,leaf=0,whole=false,notice='';
  const count=12;
  const btn=(op,label,off=false)=>`<button type="button" data-b191="${esc(op)}" ${off?'disabled':''}>${esc(label)}</button>`;
  const date=n=>[n.date,n.time].filter(Boolean).join(' · ')||'日期未记录';
  const sub=s=>`<small>${esc(s)}</small>`;
  const row=(op,name,info)=>`<button class="b191-row" type="button" data-b191="${op}">${op.startsWith('book:')?cover(books[+op.slice(5)]):''}<span>${esc(name)}${sub(info)}</span><i aria-hidden="true">›</i></button>`;
  const bookName=n=>topics.get(topicOf(n))?.name||n.topicName;
  const list=()=>notes.filter(n=>{
    if(book&&topicOf(n)!==String(book.id))return false;
    if(!term.trim())return true;
    const hay=sealed(n)?['已封存笔记',n.date,bookName(n)]:[title(n),draft(n)?.text??n.text,n.date,bookName(n),...(Array.isArray(n.tags)?n.tags:[])];
    return hay.join(' ').toLowerCase().includes(term.trim().toLowerCase());
  }).reverse();
  // 仅输出受控标签；不解析 HTML，不远程加载图片，不允许相对地址或脚本协议。
  function inline(source){
    const token=/`([^`\n]+)`|(!?)\[([^\]\n]{1,256})\]\(([^\s()]{1,2048})\)|\*\*([^*\n]+)\*\*|~~([^~\n]+)~~|\*([^*\n]+)\*/g;
    let out='',last=0;
    for(const m of source.matchAll(token)){
      out+=esc(source.slice(last,m.index));last=m.index+m[0].length;
      if(m[1])out+=`<code>${esc(m[1])}</code>`;
      else if(m[4]){
        const src=m[2]&&(online?flow.image(active.topicId,m[4]):session?.image(active,m[4]));
        if(src){out+=`<img src="${esc(src)}" alt="${esc(m[3])}">`;continue}
        let href='';try{const u=new URL(m[4]);if(/^https?:$/.test(u.protocol)&&!u.username&&!u.password)href=u.href}catch{}
        const label=esc((m[2]?'图片 · ':'')+m[3]);
        out+=href?`<a href="${esc(href)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${label}</a>`:label;
      }else if(m[5])out+=`<strong>${esc(m[5])}</strong>`;
      else if(m[6])out+=`<del>${esc(m[6])}</del>`;
      else out+=`<em>${esc(m[7])}</em>`;
    }
    return out+esc(source.slice(last));
  }
  function pagesOf(text){
    const pages=[''],limit=el.clientWidth>=580?950:490;
    let used=0,fence='',listTag='';
    const close=()=>{if(listTag)pages[pages.length-1]+=`</${listTag}>`;listTag=''};
    function put(s,tag,listType=''){
      const chars=Array.from(s);
      for(let i=0;i<Math.max(1,chars.length);){
        let end=Math.min(chars.length,i+limit);
        if(end<chars.length)for(let j=end-1;j>i+limit*.6;j--)if(/[。！？；.!? ]/.test(chars[j])){end=j+1;break}
        const chunk=chars.slice(i,end).join(''),cost=Math.max(22,end-i);
        if(used&&used+cost>limit&&!whole){close();pages.push('');used=0}
        if(listType!==listTag){close();if(listType){listTag=listType;pages[pages.length-1]+=`<${listTag}>`}}
        pages[pages.length-1]+=tag==='hr'?'<hr>':tag==='pre'?`<pre>${esc(chunk)||' '}</pre>`:`<${tag}>${inline(chunk)}</${tag}>`;
        used+=cost;i=end||1;
      }
    }
    for(const line of String(text||'').replace(/\r\n?/g,'\n').split('\n')){
      const mark=line.match(/^\s*(```|~~~)/);
      if(mark&&(!fence||fence===mark[1])){close();fence=fence?'':mark[1];continue}
      if(fence){put(line,'pre');continue}
      if(!line.trim()){close();continue}
      const h=line.match(/^(#{1,6})\s+(.+)/),li=line.match(/^\s*([-+*]|\d+[.)])\s+(.+)/);
      if(h)put(h[2],'h'+Math.min(6,h[1].length+2));
      else if(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line))put('','hr');
      else if(li)put(li[2],'li',/^\d/.test(li[1])?'ol':'ul');
      else if(/^>/.test(line))put(line.replace(/^>\s?/,''),'blockquote');
      else put(line,'p');
    }
    close();return pages;
  }
  function pager(name,index,total){
    if(total<=1)return '';
    return `<nav aria-label="${name==='leaf'?'正文':'目录'}分页">${btn(name+'-','‹ 上一页',index===0)}<label><select aria-label="跳页" data-b191-page="${name}">${Array.from({length:total},(_,i)=>`<option value="${i}" ${index===i?'selected':''}>${i+1}</option>`).join('')}</select> / ${total}</label>${btn(name+'+','下一页 ›',index===total-1)}</nav>`;
  }
  function sealPanel(kind,id){
    if(online){
      const parent=kind==='book'?book:topics.get(topicOf(active));
      return `<section class="sm-sheet"><h3>${kind==='book'?'此本':'此篇'}已封存</h3><p>封存只在界面隐藏内容，并非加密或限制访问。</p>${kind!=='book'&&parent?.visibility==='sealed'?'请先从书架解除本册封存。':kind!=='book'&&parent?.isArchived?'请先恢复归档本。':btn('unseal','解除封存')}</section>`;
    }
    if(!session)return '<p>已封存，快照不含封存正文。</p>';
    const pending=session.pending(id,kind);
    return `<section class="sm-sheet"><h3>${kind==='book'?'此本':'此篇'}已封存</h3><p>快照不含封存正文。只在本机记录解除封存的意向，不会解锁或修改原笔记。</p>${btn('unseal',pending?'撤销解除封存草稿':'解除封存 · 本机草稿')}</section>`;
  }
  function catalogue(){
    const rows=list(),total=Math.ceil(rows.length/count);
    page=Math.max(0,Math.min(page,total-1));
    return rows.slice(page*count,(page+1)*count).map(n=>row('read:'+notes.indexOf(n),title(n),[book?'':bookName(n),date(n),sealed(n)?'封存':draft(n)?'本机草稿':''].filter(Boolean).join(' · '))).join('')+pager('page',page,total)||'<p class="sm-hint">暂无匹配的笔记</p>';
  }
  function reading(){
    const n=active;
    if(online&&view==='edit')return `<form><p>${n.id?'编辑笔记':'写笔记'} · ${esc(bookName(n))}</p><label>标题<input required maxlength="300" name="title" value="${esc(n.title)}"></label><label>正文 · Markdown<textarea required name="text" rows="13">${esc(n.text)}</textarea></label>
      <label>插入图片<input data-note-image type="file" accept="image/png,image/jpeg,image/webp"></label>
      <small>每张最多 20 MB · 图片独立上传，取消编辑不会删除已上传的图片。</small>
      <div data-note-preview></div><nav>${btn('cancel','取消')}<button type="submit">保存笔记</button></nav></form>`;
    if(sealed(n))return sealPanel('sealed',n.id);
    const d=draft(n),rows=list().filter(r=>!sealed(r)),index=rows.indexOf(n);
    const error=session?.current(n).error;
    if(error)notice=error;
    if(view==='edit')return `<form><p>编辑本机草稿 · 不写入原笔记</p><label>标题<input required maxlength="300" name="title" value="${esc(title(n))}"></label><label>正文 · Markdown<textarea name="text" rows="13">${esc(d?.text??n.text)}</textarea></label>
      <label>插入本机图片<input data-note-image type="file" accept="image/png,image/jpeg,image/webp"></label>
      <small>每张最多 2 MB · 插图单独保存在本机，取消编辑或删稿不会清除图片。</small>
      <div data-note-preview></div><nav>${btn('cancel','取消')}<button type="submit">保存本机草稿</button></nav></form>`;
    const pages=pagesOf(d?.text??n.text);leaf=Math.max(0,Math.min(leaf,pages.length-1));
    const tags=Array.isArray(n.tags)?n.tags.filter(t=>typeof t==='string'&&t.trim()).map(t=>'#'+t.trim().replace(/^#/,'')):[];
    return `<article class="sm-sheet"><h3>${esc(title(n))}</h3>${sub([bookName(n),date(n),n.revision?'原稿 v'+n.revision:'',d?'本机草稿':''].filter(Boolean).join(' · '))}${tags.length?sub(tags.join('  ')):''}${d&&d.revision!==n.revision?'<p>原稿版本已变更，请核对本机草稿。</p>':''}<div class="b191-md">${pages[leaf]||'暂无正文'}</div>${pager('leaf',leaf,pages.length)}<div class="b191-tools">${whole||pages.length>1?btn('whole',whole?'分页阅读':'阅读全文'):''}${online&&!topics.get(topicOf(n))?.isArchived?btn('edit','编辑')+btn('seal','封存此篇'):''}${d?btn('reset','删除草稿'):''}${session&&!error?btn('edit','编辑本机草稿'):''}</div></article><nav>${btn('prev','‹ 上一篇',index<=0)}${sub(index>=0?`${index+1} / ${rows.length} 篇`:'不在当前搜索结果中')}${btn('next','下一篇 ›',index<0||index===rows.length-1)}</nav>`;
  }
  function draw(top=false){
    const back=view==='settings'?'取消':view==='shelf'?'记忆':view==='edit'?(active.id?'阅读':'目录'):view==='read'?'目录':'书架';
    const head=view==='settings'?'笔记本设置':view==='create'?'新建笔记本':view==='shelf'?'笔记':view==='edit'?'编辑':book?.name||'全部笔记';
    let body='';
    if(view==='shelf'){
      const renderBook=b=>row('book:'+books.indexOf(b),b.name||'未命名笔记本',[`${notes.filter(n=>topicOf(n)===String(b.id)).length} 篇`,b.visibility==='sealed'?'已封存':'',b.local197?'本机草稿':'',b.isDefault?'默认本':''].filter(Boolean).join(' · '));
      const archives=books.filter(b=>b.isArchived);
      body=row('all','全部笔记',`${notes.length} 篇 · 跨本检索`)+books.filter(b=>!b.isArchived).map(renderBook).join('');
      if(archives.length)body+=`<details class="book-archives" ${book?.isArchived?'open':''}><summary>已归档 · ${archives.length} 本</summary>${archives.map(renderBook).join('')}</details>`;
      if(online)body+=`<div class="b191-tools">${btn('create','新建笔记本')}</div>`;
      if(!books.length)body+='<p class="sm-hint">暂无普通笔记本</p>';
    }else if(view==='catalogue')body=book?.visibility==='sealed'?sealPanel('book',book.id):`<input type="search" aria-label="检索笔记" placeholder="搜索标题、正文或日期" value="${esc(term)}"><div class="b191-results">${catalogue()}</div>`;
    else if(view==='create')body=`<form><label>笔记本名称<input name="name" required maxlength="120"></label><nav>${btn('back','取消')}<button type="submit">新建笔记本</button></nav></form>`;
    else if(view!=='settings')body=reading();
    if(online&&view==='catalogue'&&book?.visibility==='visible')body+=`<div class="b191-tools">${book.isArchived?'':btn('write','写笔记')}${btn('seal','封存此本')}</div>`;
    el.innerHTML=`<section class="b191"><header>${btn('back','‹ '+back)}${view==='catalogue'&&book?cover(book):''}<h2>${esc(head)}</h2>${(session||online&&book?.visibility==='visible')&&view==='catalogue'&&book?.kind==='standard'?btn('settings','设置'):''}</header><small role="status">${esc(notice)}</small>${body}</section>`;
    notice='';if(top)el.scrollIntoView({block:'start'});
    if(view==='settings'){
      const archived=!!book.isArchived;
      bookSettings(el,book,books,message=>{
        if(online){bookPrefs(book);view='catalogue';notice=message;draw(true);return}
        view='catalogue';notice=archived===!!book.isArchived?'本机设置已保存。':book.isArchived?'已归档，仍可在书架中查看。':'已恢复到记忆首页。';draw(true);
      },online?saveTopic:null);return;
    }
    if(view==='edit'){
      el.querySelector('form nav').before(el.querySelector('[role=status]'));
      preview(el.querySelector('textarea').value);
    }
    if(session)mountImports({el,view,book,active});
  }
  function status(text){el.querySelector('[role=status]').textContent=text}
  function preview(text){
    const panel=el.querySelector('[data-note-preview]'),urls=online?[...text.matchAll(/!\[[^\]\n]*\]\(([^\s()]+)\)/g)].map(m=>flow.image(active.topicId,m[1])).filter(Boolean):session.preview(active,text);
    if(panel.urls===urls)return;
    panel.urls=urls;
    panel.innerHTML=urls.map(src=>`<img src="${esc(src)}" alt="笔记插图">`).join('');
  }
  async function insert(input){
    const form=input.form,file=input.files[0];if(!file)return;
    const live=()=>form.isConnected&&!signal.aborted&&el.contains(form);
    const text=form.elements.text,submit=form.querySelector('[type=submit]');
    input.value='';input.disabled=submit.disabled=text.readOnly=true;status(online?'正在上传图片…':'正在保存本机图片…');
    const result=online?await run({kind:'image',key:active.topicId,file}):await editor.insert(file,live);if(!live()||result.stale)return;
    input.disabled=submit.disabled=text.readOnly=false;
    if(result.error)return status(result.error);
    text.setRangeText(result.markdown,text.selectionStart,text.selectionStart,'end');
    preview(text.value);status(online?'图片已上传，正文尚未保存。':'图片已存本机，正文尚未保存。');text.focus();
  }
  async function run(intent){
    if(busy)return {error:'正在提交，请稍候。'};
    busy=true;el.inert=true;
    try{return await flow.commit(intent)}finally{busy=false;el.inert=false}
  }
  async function saveTopic(change,cover){
    const result=await run({kind:'topic',key:book.id,updatedAt:book.updatedAt,change,cover});
    return live()?result:{stale:true};
  }
  async function submit(intent){
    status('正在核对…');
    const result=await run(intent);if(!live()||result.stale)return;
    if(result.error){
      status(result.error);
      if(result.verify&&!verification){
        verification=intent;
        for(const field of el.querySelectorAll('form input,form textarea'))field.readOnly=true;
        for(const field of el.querySelectorAll('[type=submit],[data-note-image],[data-b191="seal"],[data-b191="unseal"]'))field.disabled=true;
        el.querySelector('[role=status]').insertAdjacentHTML('afterend',btn('verify','重新核对'));
      }
      return;
    }
    const editing=view==='edit';
    if(result.kind==='note'){
      active=notes.find(n=>n.id===result.key);view='read';
      const index=list().indexOf(active);if(index>=0)page=Math.floor(index/count);
    }else{book=topics.get(String(result.key));view='catalogue'}
    resetFlow();notice='已保存并核对。';draw(!editing);if(editing)window.scrollTo(0,readY);
  }
  const noteIntent=change=>({kind:'note',key:active.id,topicId:active.topicId,revision:active.revision,change});
  el.onsubmit=e=>{
    e.preventDefault();e.stopPropagation();if(signal.aborted||busy||verification)return;
    if(online&&view==='create')return submit({kind:'topic',change:{name:e.target.elements.namedItem('name').value.trim(),kind:'standard'}});
    if(view!=='edit')return;
    if(online)return submit(noteIntent({title:e.target.elements.title.value,body:e.target.elements.text.value,topicId:active.topicId,visibility:'visible'}));
    const form=e.target,result=editor.save(Object.fromEntries(new FormData(form)));
    if(result.verify){
      form.elements.title.readOnly=form.elements.text.readOnly=true;
      form.querySelector('[data-note-image]').disabled=true;
      form.querySelector('[type=submit]').textContent='重新核对';
    }
    if(result.error)return status(result.error);
    notice='本机草稿已保存，原稿未改动。';view='read';draw();window.scrollTo(0,readY);
  };
  el.oninput=e=>{if(view==='edit'&&e.target.name==='text')preview(e.target.value);if(e.target.type==='search'&&!e.isComposing){term=e.target.value;page=0;el.querySelector('.b191-results').innerHTML=catalogue()}};
  el.onchange=e=>{if(e.target.matches('[data-note-image]'))return insert(e.target);const name=e.target.dataset.b191Page;if(!name)return;if(name==='leaf')leaf=Number(e.target.value);else page=Number(e.target.value);draw(true)};
  el.onclick=e=>{
    const button=e.target.closest('button[data-b191]');if(!button)return;e.stopPropagation();
    const [op,id]=button.dataset.b191.split(':');
    if(op==='back'&&view==='shelf'){shell().navigate('visual','overview');return}
    const from=view;
    if(online){
      if(!live()||busy)return;
      if(op==='verify')return submit(verification);
      if(verification){
        if(!['back','cancel'].includes(op))return status('请先核对结果，或返回目录检查。');
        resetFlow();view='shelf';book=active=null;draw(true);return;
      }
      if(op==='seal'||op==='unseal'){
        const topic=view==='catalogue',visibility=op==='seal'?'sealed':'visible';
        const target=topic?book.name:title(active);
        if(!confirm(`${op==='seal'?'封存':'解除封存'}「${target}」？${topic?'此操作影响整本。':''}封存仅隐藏展示，不加密，也不限制资源访问。`))return;
        return submit(topic?{kind:'topic',key:book.id,updatedAt:book.updatedAt,change:{visibility}}:noteIntent({visibility}));
      }
      if(op==='create'){view='create';draw(true);return}
      if(op==='write'){listY=window.scrollY;readY=0;leaf=0;active={topicId:book.id,title:'',text:''};view='edit';draw(true);return}
      if((op==='back'||op==='cancel')&&view==='edit'&&!active.id){view='catalogue';draw();window.scrollTo(0,listY);return}
      if(op==='back'&&view==='settings')resetFlow();
    }
    if(op==='back')view=view==='edit'?'read':view==='read'||view==='settings'?'catalogue':'shelf';
    else if(op==='settings'&&book)view='settings';
    else if(op==='all'||op==='book'){book=op==='all'?null:books[Number(id)];active=null;view='catalogue';page=0;term=''}
    else if(op==='read'){listY=window.scrollY;active=notes[Number(id)];session?.reopen(active);leaf=0;view='read'}
    else if(op==='edit'){readY=window.scrollY;editor=session?.editor(active);view='edit'}
    else if(op==='cancel')view='read';
    else if(op==='whole'){whole=!whole;leaf=0}
    else if(op==='page+'||op==='page-')page+=op==='page+'?1:-1;
    else if(op==='leaf+'||op==='leaf-')leaf+=op==='leaf+'?1:-1;
    else if(op==='prev'||op==='next'){
      const all=list(),rows=all.filter(n=>!sealed(n));const target=rows[rows.indexOf(active)+(op==='next'?1:-1)];if(!target)return;
      active=target;session?.reopen(active);leaf=0;page=Math.floor(all.indexOf(active)/count);
    }else if(op==='reset'){
      if(!confirm('只删除本机草稿，恢复查看快照原稿？'))return;
      const result=session.editor(active).save(null);
      if(result.error)return status(result.error);
      leaf=0;
    }else if(op==='unseal'){
      notice=view==='catalogue'?session.toggle(book.id,'book'):session.toggle(active.id,'sealed');
    }else return;
    if(from==='edit'||(from==='read'&&view==='catalogue')){
      draw();window.scrollTo(0,from==='edit'?readY:listY);return;
    }
    draw(true);
  };
  if(bookTarget!==null&&books[+bookTarget]){book=books[+bookTarget];view='catalogue';}bookTarget=null;
  draw();
}

  // 本机工作副本：只拼入展示数组，不进入时间轴、注入配置或任何远端请求。
  const importCache197=new WeakMap();
  function mountImports(context){
    if(!data||!memory?.id||tab!=='overview'||(category&&!['notes','rules'].includes(category)))return;
    if(!context&&category==='rules'){
      const panel=root.querySelector('.sm-rules');
      if(panel)mountRemoteRules(panel,RuleService.session(memory));
      return;
    }
    if(!window.MemoryMockCore||window.MemoryHTTPRoutes)return;
    const owner=data,mid=memory.id,key=MemoryStore.keys(mid).imports;
    const alive=()=>owner===data&&memory?.id===mid&&(!shell()?.current||shell().current()?.id===mid);
    const writable=b=>b.kind==='standard'&&b.visibility==='visible'&&!b.isArchived;
    let state=importCache197.get(owner);
    if(!state){
      const {rules=[],notes=[],notebooks=[]}=owner;
      state={rules,notes,notebooks,rows:[],raw:null};importCache197.set(owner,state);
      try{
        state.raw=MemoryStore.getItem(key);
        const saved=JSON.parse(state.raw||'[]');
        if(!Array.isArray(saved)||!saved.every(r=>r&&['rule','book','note'].includes(r.type)&&/^local197-[a-f0-9]+$/.test(r.id)&&typeof r.title==='string'&&typeof r.text==='string'&&Number.isFinite(Date.parse(r.utc))&&Array.isArray(r.tags)&&r.tags.every(t=>typeof t==='string')))throw Error();
        state.rows=saved;
      }catch{state.error='本机草稿读取失败。为防止覆盖，请检查浏览器存储。';}
      if(state.rows.length){apply();if(context?.book)bookTarget=owner.notebooks.filter(b=>b.kind==='standard').findIndex(b=>b.id===context.book.id);render();return;}
    }
    function apply(){
      const books=state.notebooks.map(b=>({...b,name:b.baseName??b.name,isArchived:b.baseArchive??b.isArchived,baseName:undefined,pattern:undefined,photo:null})),notes=state.notes.slice(),rules=state.rules.slice();
      for(const r of state.rows)if(r.type==='book')books.push({id:r.id,name:r.title,kind:'standard',visibility:'visible',count:0,local197:true,createdAt:r.utc,updatedAt:r.utc});
      for(const r of state.rows){
        if(r.type==='rule')rules.push({id:r.id,title:r.title,text:r.text,enabled:false,local197:true});
        if(r.type!=='note')continue;
        const book=books.find(b=>b.id===r.topic&&b.kind==='standard'&&b.visibility==='visible');if(!book)continue;
        const local=new Date(Date.parse(r.utc)+28800000).toISOString();
        notes.push({id:r.id,title:r.title,text:r.text,tags:r.tags,topicId:book.id,topicName:book.name,topicKind:'standard',kind:'notes',visibility:'visible',date:local.slice(0,10),time:local.slice(11,16),createdAt:r.utc,updatedAt:r.utc,local197:true});
        book.count=Number(book.count||0)+1;
      }
      books.forEach(bookPrefs);
      Object.assign(owner,{notebooks:books,notes,rules});
    }
    function persist(rows,topic){
      if(!alive()||state.error)return false;
      try{
        if(MemoryStore.getItem(key)!==state.raw){alert('其他窗口已改动本机草稿，请复制未保存的正文并刷新。');return false;}
        const text=JSON.stringify(rows);MemoryStore.setItem(key,text);state.raw=text;
      }catch{alert('本机存储空间不足或不可用。未保存，请先复制正文。');return false;}
      state.rows=rows;apply();
      const pos=data.notebooks.filter(b=>b.kind==='standard').findIndex(b=>b.id===topic);bookTarget=pos<0?null:pos;
      return true;
    }
    const panel=context?.el.querySelector('.b191');
    if(!panel||panel.querySelector('.imp197-actions'))return;
    const tools=document.createElement('div');tools.className='imp197-actions';
    const button=(host,label,run)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=e=>{e.stopPropagation();if(alive())run();};host.append(b);return b;};
    const remove=(r,topic)=>{
      if(!confirm(`删除「${r.title}」的本机草稿？正式记忆库不受影响。`))return;
      if(persist(state.rows.filter(x=>x.id!==r.id),topic)){
        if(r.type==='book')try{MemoryStore.removeItem(prefKey(r.id));}catch{}
        if(r.type==='note')try{MemoryStore.removeItem(MemoryStore.keys(mid).books+'note:'+encodeURIComponent(r.id));}catch{}
        render();
      }
    };
    const add=(type,label,file=false,host=tools)=>button(host,label,()=>compose(type,file));
    {
      const {view,book,active}=context;
      if(view==='edit'||(view!=='shelf'&&book?.visibility==='sealed')||active?.visibility==='sealed'&&view==='read')return;
      if(view==='read'){
        if(!active?.local197)return;
        const meta=panel.querySelector('article>small');if(meta)meta.textContent=meta.textContent.replace('原稿','本机草稿');
        button(tools,'移除本机笔记',()=>remove(active,active.topicId));
      }else{
        if(view==='shelf'||!book)add('book','新建笔记本');
        if((!book||writable(book))&&data.notebooks.some(writable)){add('note','写笔记');add('note','导入文件',true);}
        if(book?.local197&&!book.count)button(tools,'移除空本',()=>remove({id:book.id,title:book.name,type:'book'}));
      }
    }
    if(state.error)tools.textContent=state.error;
    if(tools.childNodes.length)panel.querySelector('header,.ex-title')?.after(tools);
    function compose(type,file){
      if(!panel.isConnected||root.querySelector('.imp197'))return;
      const isBook=type==='book',isNote=type==='note',books=data.notebooks.filter(writable);
      const title=(file?'导入':'新建')+(isBook?'笔记本':'笔记');
      const d=document.createElement('dialog');d.className='imp197';d.setAttribute('aria-label',title);
      d.innerHTML=`<form autocomplete="off"><header><button type="button" data-cancel>取消</button><strong>${title}</strong><button data-save>${isBook?'创建':'预览'}</button></header><section><small>仅此浏览器保存，不上传、不注入。请勿填写密钥。</small><div data-fields>
        ${isNote?'<label>笔记本<select name="topic"></select></label>':''}
        ${file?'<label>UTF-8 文本 · .md / .txt · 最多 512 KB<input type="file" accept=".md,.markdown,.txt,text/plain,text/markdown"></label>':''}
        <label>${isBook?'笔记本名称':'标题'}<input name="title" required maxlength="120"></label>
        ${isNote?'<label>标签<input name="tags" maxlength="240" placeholder="用逗号分隔，可不填"></label>':''}
        ${isBook?'':'<label>正文<textarea name="text" required rows="9" placeholder="Markdown 或纯文本"></textarea></label>'}
        </div><div data-preview hidden><h3></h3><small></small><div class="imp197-text"></div></div><p role="alert"></p></section></form>`;
      root.append(d);const q=s=>d.querySelector(s),form=q('form'),field=k=>form.elements.namedItem(k),save=q('[data-save]'),cancel=q('[data-cancel]'),preview=q('[data-preview]');
      const err=t=>q('[role=alert]').textContent=t;
      const live=()=>alive()&&panel.isConnected&&d.open&&d.isConnected&&!panel.closest('[hidden]');
      const close=()=>{d.close();d.remove();};
      const signal=routeSignal;
      signal.addEventListener('abort',close,{once:true});
      d.onclose=()=>{signal.removeEventListener('abort',close);d.remove();};
      if(isNote)for(const b of books)field('topic').add(new Option(b.name,b.id,false,context?.book?b.id===context.book.id:!!b.isDefault));
      let seq=0,checked=null;
      if(file){
        save.disabled=true;
        q('[type=file]').onchange=async e=>{
          const ticket=++seq,f=e.target.files[0];save.disabled=true;err('');if(!f)return;
          if(!/\.(md|markdown|txt)$/i.test(f.name)||!f.size||f.size>524288){err('请选择非空的 Markdown 或 TXT 文件，最大 512 KB。');return;}
          try{
            const body=new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer());if(!live()||ticket!==seq)return;
            if(!body.trim()||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(body))throw Error();
            field('title').value=f.name.replace(/\.[^.]+$/,'').slice(0,120);field('text').value=body;save.disabled=false;
          }catch{if(live()&&ticket===seq)err('无法读取，请使用 UTF-8 编码的纯文本文件。');}
        };
      }
      cancel.onclick=()=>{if(!checked){close();return;}checked=null;preview.hidden=true;q('[data-fields]').hidden=false;save.textContent='预览';cancel.textContent='取消';err('');};
      form.onsubmit=e=>{
        e.preventDefault();e.stopPropagation();if(!live()||save.disabled)return;
        const name=field('title').value.trim(),text=field('text')?.value||'',topic=field('topic')?.value;
        const tags=[...new Set((field('tags')?.value||'').split(/[,，]/).map(x=>x.trim()).filter(Boolean))];
        if(!name||name.length>120||(!isBook&&!text.trim()))return err('请填写名称和必要的正文。');
        if(new TextEncoder().encode(text).length>524288)return err('正文请控制在 512 KB 内。');
        const same=v=>String(v).trim().normalize().toLowerCase()===name.normalize().toLowerCase();
        if(isBook&&data.notebooks.some(b=>same(b.name)))return err('名称已存在，请换个名字。');
        if(isNote&&!books.some(b=>String(b.id)===topic))return err('请先选择一个可写的普通笔记本。');
        const r={title:name,text,tags,topic,type};
        if(!isBook&&!checked){
          checked=r;err('');q('[data-fields]').hidden=true;preview.hidden=false;save.textContent='保存草稿';cancel.textContent='返回';
          q('h3').textContent=name;
          q('[data-preview] small').textContent=[field('topic').selectedOptions[0].text,...tags.map(t=>'#'+t)].join(' · ');
          q('.imp197-text').textContent=text;q('section').scrollTop=0;return;
        }
        const id='local197-'+Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');
        const item={...(checked||r),id,utc:new Date().toISOString()};
        if(!persist([...state.rows.filter(x=>x.id!==id),item],isBook?id:item.topic))return;
        close();render();
        shell()?.toast?.('已保存本机草稿');
      };
      d.showModal();
    }
  }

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

// 每库一个进行中的流程。离页只停轮询，不取消已发出的写；回页先核对任务与档案。
function createLiveDreams(port,{schedule=setTimeout,cancel=clearTimeout}={}){
  const active=['accepted','queued','running'];
  let state={phase:'loading',rows:[],eligible:[],day:''},timer,listener,busy=false,pending,editing=false,autoBusy=false,autoWritable=false,epoch=0;
  const rejected=e=>[400,403,404,409,422].includes(e?.status);
  function publish(patch){
    state={...state,...patch};
    state.canStart=!busy&&!editing&&!pending&&['idle','completed','failed','rejected'].includes(state.phase);
    cancel(timer);
    if(listener&&!busy&&active.includes(state.phase))timer=schedule(query,2000);
    listener?.(state);return state;
  }
  async function query(){
    if(busy||editing)return state;
    busy=true;cancel(timer);
    const issued=epoch;
    let patch;
    try{
      const {task,...archive}=await port.archive(state.rows);
      const has=day=>archive.rows.some(r=>r.date===day);
      let phase=task?.phase||'idle',day=task?.day||'';
      if(pending&&has(pending.day)){
        if(!active.includes(phase)){day=pending.day;phase='completed'}
        pending=null;
      }else if(pending&&(!task||day!==pending.day||pending.key&&pending.key!==task.key||pending.previous&&pending.previous===task.key)){
        phase='unknown';day=pending.day;
      }
      if(active.includes(phase))pending=task;
      if(phase==='failed')pending=null;
      if(phase==='completed'&&!has(day)&&pending)phase='refreshFailed';
      else if(phase==='completed'&&!has(day))phase='idle'; // 当前内容范围不可见的历史任务
      if(phase==='completed'&&state.phase!=='completed')port.invalidate();
      const missing=new Set(archive.missing);
      const available=archive.eligible.filter(d=>!has(d)&&(!archive.missing||!archive.rows.length||d<archive.rows[0].date||missing.has(d))).sort().reverse();
      patch={...archive,available,phase,day:phase==='idle'?'':day,key:task?.key};
    }catch{patch={phase:state.phase==='refreshFailed'?'refreshFailed':pending?'unknown':'readFailed',rows:[]}}
    busy=false;
    if(issued!==epoch)return listener?query():state;
    return publish(patch);
  }
  async function start(day){
    if(!state.canStart||busy||editing||!state.available?.includes(day)||state.rows.some(r=>r.date===day))return state;
    busy=true;pending={day,previous:state.key};publish({phase:'submitting',day});
    try{
      pending=await port.submit(day);busy=false;
      return publish({phase:'accepted',day:pending.day});
    }catch(e){
      busy=false;
      if(rejected(e)){pending=null;return publish({phase:'rejected'})}
      publish({phase:'unknown'});return query();
    }
  }
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const fields=['nsfwEnabled','multipliers','excludedTypes','oneShot'];
  function changes(base,draft){
    const keys=fields.filter(k=>!same(base[k],draft[k]));
    // 先启用新类型，关闭则交给服务在最后校验、清除不再允许的牵引。
    if(base.nsfwEnabled&&!draft.nsfwEnabled){
      keys.push(keys.shift());
      if(!draft.oneShot&&base.oneShot.includes('erotic'))keys.splice(keys.indexOf('oneShot'),1);
    }
    return [...keys.map(k=>[k,draft[k]]),...Object.keys(base.prompts).filter(k=>(draft.nsfwEnabled||!k.includes('erotic'))&&draft.prompts[k]!==base.prompts[k]).map(k=>[k,draft.prompts[k]??null])];
  }
  async function savePreferences(base,draft){
    if(editing||busy||pending)return 'busy';
    editing=true;publish({});
    let sent=false,saved=false,checking=false,result='readFailed';
    try{
      const current=await port.preferences();
      if(base.revision!==current.revision||fields.some(k=>!same(base[k],current[k]))||current.pinVersion!==base.pinVersion||Object.keys(base.prompts).some(k=>base.prompts[k]!==current.prompts[k]||base.custom[k]!==current.custom[k]))return 'conflict';
      const updates=changes(base,draft);
      const batch=base.revision&&updates.some(([key])=>fields.includes(key))?
        [['policy',{...draft,revision:base.revision}],...updates.filter(([key])=>!fields.includes(key))]:updates;
      for(const [key,value] of batch){sent=true;await port.write(key,value);saved=true}
      checking=true;
      const actual=await port.preferences();
      result=updates.every(([k,v])=>fields.includes(k)?same(actual[k],v):v===null?!actual.custom[k]:actual.prompts[k]===v)?'saved':'conflict';
    }catch(e){result=!sent?'readFailed':checking?'refreshFailed':saved?'partial':rejected(e)?'rejected':'unknown'}
    finally{
      editing=false;
      if(sent){
        port.invalidate();publish({rows:[],phase:'loading'});
        const refreshed=await query();
        if(result==='saved'&&refreshed.phase==='readFailed')result='refreshFailed';
      }else publish({});
    }
    return result;
  }
  async function automatic(value){
    if(autoBusy)return;
    if(typeof value==='boolean'&&!autoWritable)return {enabled:state.enabled,disabled:true,note:'自动织梦仅供查看。'};
    autoBusy=true;autoWritable=false;
    let note='';
    try{
      if(typeof value==='boolean'){
        try{const receipt=await port.setAutomatic(value);note=receipt.startFailed?'设置已保存，但后台启动失败。':'已提交。'}catch{note='未确认保存，以下为重新读取的状态。'}
        port.invalidate();
      }
      const r=await port.automatic();
      if(typeof r.modules?.dream!=='boolean')throw Error();
      autoWritable=!r.readOnly;
      return {enabled:r.modules.dream,disabled:!!r.readOnly,note:note+(r.readOnly?'当前库只读。':r.running?'后台运行中。':'后台未运行。')};
    }catch{return {enabled:state.enabled,disabled:true,note:value===undefined?'独立自动织梦接口不可用，仅供查看。':'开关结果待核对，请重开设置。'}}
    finally{autoBusy=false}
  }
  return {start,query,automatic,savePreferences,preferences:port.preferences,preview:port.preview,
    subscribe(fn){
      epoch++;listener=fn;fn(state);query();
      return ()=>{
        if(listener!==fn)return;
        epoch++;listener=null;cancel(timer);state={...state,rows:[],canStart:false};
      };
    }
  };
}
if(typeof module!=='undefined')module.exports=createLiveDreams;

  const liveDreamsById=new Map();
  function dreamService(m){
    const routes=window.MemoryHTTPRoutes;
    if(!routes)return window.MemoryDreams.forMemory(m);
    if(!routes.dream)throw Error('织梦接口未接入');
    if(!liveDreamsById.has(m.id))liveDreamsById.set(m.id,createLiveDreams(dreamHttpPort(routes,m.id,MemoryAPI.invalidate)));
    return liveDreamsById.get(m.id);
  }
  function dreamBook206(){
    const b={kind:'standard',id:'dream206',dream206:true,name:'梦的记录',count:data.dreams.length};
    bookPrefs(b);return b;
  }
  function dreamCover(){
    const b=dreamBook206();return cover(b.photo||b.pattern!=null?b:null);
  }
  function mountDreams(host){
    const owner=memory.id,signal=routeSignal;
    let service,day='',status={phase:'unavailable',rows:[]};
    try{service=dreamService(memory)}catch{/* 正式接口缺失时只浏览快照。 */}
    const live=!!window.MemoryHTTPRoutes&&!!service;
    let revision=0,previewId=0,saving=false;
    const labels={beautiful:'美梦',nightmare:'噩梦',erotic:'绮梦',beautiful_erotic:'美梦·绮染',nightmare_erotic:'噩梦·绮染'};
    const types=Object.keys(labels),steps=[0,.25,.5,.75,1,1.25,1.5,2,3];
    let all=live?[]:data.dreams.slice().sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
    let days=[...new Set(data.events.filter(x=>x.kind==='summaries'&&x.date).map(x=>x.date))].sort().reverse();
    const q=s=>host.querySelector(s),isCurrent=()=>host.isConnected&&!signal?.aborted&&owner===memory.id;
    let view='list',page=0,search='',raw=null,config,blocked=false,prompt='common-core';
    async function openSettings(){
      const key=++revision;
      if(live){
        try{const value=await service.preferences();if(key===revision)raw=value}
        catch{if(isCurrent()&&key===revision)shell().toast('梦境设置读取失败，请重新打开。');return}
        if(!isCurrent()||key!==revision)return;
      }
      load();draw('settings');
    }
    function load(){
      let v={};blocked=false;
      try{if(live)v=raw;else ({version:raw,prefs:v}=service.preferences());}catch{blocked=true;}
      config={nsfwEnabled:v.nsfwEnabled===true,oneShot:types.includes(v.oneShot)?v.oneShot:'',excludedTypes:types.filter(t=>Array.isArray(v.excludedTypes)&&v.excludedTypes.includes(t)),multipliers:Object.fromEntries(types.map(t=>[t,steps.includes(v.multipliers?.[t])?v.multipliers[t]:1])),prompts:{}};
      for(const t of ['common-core',...types])if(typeof v.prompts?.[t]==='string')config.prompts[t]=v.prompts[t];
    }
    const visible=()=>config.nsfwEnabled?types:types.slice(0,2);
    const btn=(op,label,off=false)=>`<button type="button" data-d206="${op}" ${off?'disabled':''}>${esc(label)}</button>`;
    const opt=(id,title,value)=>`<option value="${esc(id)}" ${id===value?'selected':''}>${esc(title)}</option>`;
    const messages={unavailable:'织梦接口未接入，仅可浏览。',idle:'',accepted:'已受理，等待排队',queued:'排队中',running:'模拟织梦中',completed:'示例已收录',rejected:'未受理，请核对是否已有示例或本机存储不可用。',failed:'织梦失败',readFailed:'档案读取失败，仅显示快照，请重新查询。',unknown:'结果未知，请重新查询档案，勿重复发起。',refreshFailed:'任务完成，但档案刷新失败，请重新查询。'};
    if(live)Object.assign(messages,{loading:'正在读取档案…',submitting:'正在提交…',accepted:'已受理，等待查询',running:'织梦中',completed:'已收录',rejected:'未受理，请核对日期与权限。',readFailed:'档案读取失败，请重新查询。'});
    function controls(){
      return `<div class="dream-actions"><input type="date" aria-label="梦境归属日期" data-d206-day value="${esc(day)}">${btn('all','全部',!day)}${btn('generate','手动织梦')}${btn('query','查询',!service)}</div>
        <small class="dream-note">${live?'':service?'本机模拟 · 不调用模型，每日最多一场示例。'+(days[0]?'默认日期：'+esc(days[0]):'请先选择日期。'):''}</small><div role="status" data-d206-status></div>`;
    }
    function feedback(){
      const note=q('[data-d206-status]');if(!note)return;
      note.dataset.phase=status.phase;
      note.textContent=[status.day,messages[status.phase]].filter(Boolean).join(' · ');
      const target=day||days[0],exists=all.some(r=>r.date===target);
      if(live){
        q('.dream-note').textContent=`已挖掘 ${status.eligible?.length||0} 天 · ${exists?'该日已有记录':day&&!status.eligible?.includes(day)?'该日尚未完成挖掘':day&&!days.includes(day)?'该日暂不可生成':target?'织梦日期：'+target:'暂无可用日期'}`;
      }
      q('[data-d206=generate]').disabled=!status.canStart||!target||live&&(exists||!days.includes(target));
      q('[data-d206=all]').disabled=!day;
    }
    function results(){
      const term=search.trim().toLowerCase(),dated=day?all.filter(d=>d.date===day):all,rows=term?dated.filter(d=>[d.title,d.date,d.text].join(' ').toLowerCase().includes(term)):dated;
      const pages=Math.max(1,Math.ceil(rows.length/12));page=Math.min(page,pages-1);
      q('.d206-count').textContent=`${rows.length} 场`;
      q('.d206-results').innerHTML=rows.slice(page*12,page*12+12).map(d=>`<details class="d206-item"><summary><span>${esc(d.title||'未命名的梦')}</span><time>${esc(d.date||'日期未记')}</time></summary><div class="d206-text sm-sheet">${esc(d.text||'暂无正文')}</div></details>`).join('')+(rows.length?'':`<p class="sm-hint">${['loading','submitting','accepted','queued','running','unknown','readFailed','refreshFailed'].includes(status.phase)?'档案待核对':status.phase==='failed'&&day===status.day?'本次织梦未成功':term?'没有找到符合条件的梦':day?'这一天没有记录梦境':'还没有记录梦境'}</p>`)+(pages>1?`<nav>${btn('prev','‹ 上一页',page===0)}<label><select aria-label="梦境页码" data-d206-page>${Array.from({length:pages},(_,i)=>opt(i,`${i+1} / ${pages}`,page)).join('')}</select></label>${btn('next','下一页 ›',page+1===pages)}</nav>`:'');
    }
    // 只做相对概率预览。第一重选基调，第二重在该基调内分配；排除只作用于最终类型。
    function weights(){
      const m=config.multipliers,available=t=>visible().includes(t)&&!config.excludedTypes.includes(t);
      const values={erotic:available('erotic')?10*m.erotic:0};
      for(const [t,base,ratio] of [['beautiful',80,20],['nightmare',10,10]]){
        const other=t+'_erotic',plain=available(t)?100-ratio:0,overlay=available(other)?ratio*m[other]:0;
        const scale=plain+overlay?base*m[t]/(plain+overlay):0;
        values[t]=plain*scale;values[other]=overlay*scale;
      }
      const total=Object.values(values).reduce((a,b)=>a+b,0);
      return total?visible().map(t=>`${labels[t]} ${(values[t]*100/total).toFixed(1)}%`).join(' · '):'';
    }
    async function previewPolicy(){
      const key=++previewId,target=q('[data-d206-result]');
      if(!raw.revision&&raw.nsfwEnabled!==config.nsfwEnabled){target.textContent='草稿估算 · '+target.textContent+'（保存内容范围后可核对正式分布）';return}
      q('[data-d206=save]').disabled=true;
      let result;
      try{result=await service.preview({...config,revision:raw.revision})}catch{}
      if(!isCurrent()||key!==previewId||!target.isConnected)return;
      if(result?.valid===true&&result.nsfwEnabled===config.nsfwEnabled&&visible().every(t=>Number.isFinite(result.final?.[t]))){
        q('[data-d206=save]').disabled=blocked||saving||!weights();
        target.textContent='随机分布 · '+visible().map(t=>`${labels[t]} ${(result.final[t]*100).toFixed(1)}%`).join(' · ');
      }else{
        target.textContent=result?.valid===false?'守护和倍率未留下可用类型。':'正式预览不可用，请重新查询设置。';
        q('[data-d206=save]').disabled=true;
      }
    }
    function update(){
      const preview=weights();q('[data-d206-result]').textContent=preview||'至少保留一种随机梦向，并将对应基调倍率调到 0 以上。';
      q('[data-d206=save]').disabled=blocked||!preview||saving;
      q('[data-d206-conflict]').textContent=config.excludedTypes.includes(config.oneShot)?'下一场牵引优先于守护，之后仍按守护排除。':'';
      if(live)previewPolicy();
    }
    function options(){
      const list=visible();if(!list.includes(config.oneShot))config.oneShot='';
      if(!list.includes(prompt))prompt='common-core';
      q('.d206-options').innerHTML=`<label>梦向牵引<select data-d206-pin>${opt('','随机',config.oneShot)}${list.map(t=>opt(t,labels[t],config.oneShot)).join('')}</select></label>
        <small>只指定下一场，可越过守护。正式织梦成功后才解除牵引。</small><small data-d206-conflict></small>
        <details><summary>安梦守护</summary><small>勾选后，该类型不再随机出现。</small>${list.map(t=>`<label>${labels[t]}<input type="checkbox" data-d206-block="${t}" ${config.excludedTypes.includes(t)?'checked':''}></label>`).join('')}</details>
        <details><summary>梦谱调律</summary><small>倍率调整相对权重。${config.nsfwEnabled?'先选择基调，再决定是否绮染。':''}</small>${list.map((t,i)=>`<label>${labels[t]}${config.nsfwEnabled&&i<2?'基调':''}<select data-d206-weight="${t}">${steps.map(v=>opt(v,v+' ×',config.multipliers[t])).join('')}</select></label>`).join('')}${btn('reset','恢复默认倍率')}</details>
        <small aria-live="polite" data-d206-result></small>
        ${live?'<small>素材从归属日随机取 1 至 10 条经历，再从此前取至多 4 条，不重复抽取。当天没有经历则不生成。</small>':''}
        <details><summary>织梦秘典</summary><label>自定义规则<select data-d206-prompt>${opt('common-core','公共织梦规则',prompt)}${list.map(t=>opt(t,labels[t],prompt)).join('')}</select></label>
          <textarea rows="7" aria-label="织梦规则草稿" placeholder="${live?'填写本库织梦规则':'填写本机草稿，留空表示沿用默认规则。快照不含服务端规则。'}">${esc(config.prompts[prompt]||'')}</textarea><small data-d206-source></small>${btn('clear',live?'恢复本项默认':'清空本项草稿')}</details>`;
      showPrompt();update();
    }
    function showPrompt(){
      const area=q('textarea');area.value=config.prompts[prompt]||'';
      if(!live)return;
      const available=Object.hasOwn(raw.prompts,prompt);
      area.disabled=!available;q('[data-d206=clear]').disabled=!available||!raw.custom[prompt];
      q('[data-d206-source]').textContent=!available?'请先保存内容开关后重开。':!Object.hasOwn(config.prompts,prompt)?'保存后恢复内置规则。':raw.custom[prompt]?'本库自定义':'内置规则';
    }
    async function automatic(value){
      const field=q('[data-d206-auto]');field.disabled=true;
      const result=await service.automatic(value);
      if(!result||!isCurrent()||!field.isConnected)return;
      field.checked=!!result.enabled;field.disabled=result.disabled;
      q('[data-d206-auto-note]').textContent=result.note+(result.disabled?'':' 自动织梦在昨日正常挖掘成功后触发，不补织旧日。');
    }
    function draw(next,top=true){
      view=next;
      const list=view==='list',settings=view==='settings';
      host.innerHTML=`<section class="b191 d206"><header>${btn('back',list?'‹ 记忆':settings?'‹ 取消':'‹ 设置')}${list?dreamCover():''}<h2>${list?'梦的记录':settings?'梦境设置':'更换封面'}</h2>${list?'<small class="d206-count"></small>'+btn('settings','设置'):''}</header>
        ${list?`<input type="search" placeholder="搜索梦境标题、正文或日期" aria-label="搜索梦境" value="${esc(search)}">${controls()}<div class="d206-results"></div>`:settings?`<div class="d206-prefs">
          <button type="button" data-d206="cover">${dreamCover()}<span>个性封面</span>›</button>
          <label>自动织梦<input type="checkbox" role="switch" data-d206-auto></label><small data-d206-auto-note>${live?'正在核对后台状态…':service?'本机模拟开关，与自动化页同步，立即保存。不会实际定时运行。':'自动织梦接口未接入。'}</small>
          ${controls()}
          <label>开启绮染<input type="checkbox" role="switch" data-d206-advanced ${config.nsfwEnabled?'checked':''}></label>
          <div class="d206-options"></div><small role="status" data-d206-save-note>${live?'分项保存到当前记忆体，自动开关和封面单独保存。手动织梦只使用已保存的规则。':blocked?'无法读取本机设置，未覆盖原数据。':'仅保存到当前浏览器，不会启动织梦任务。封面单独保存。'}</small>${btn('save',live?'保存梦境设置':'保存本机设置')}</div>`:''}</section>`;
      if(list){feedback();results()}else if(settings){
        feedback();options();const auto=q('[data-d206-auto]');
        if(live)automatic();else try{auto.checked=service.automatic()}catch{auto.disabled=true}
      }else{
        bookSettings(host,dreamBook206(),[],()=>{if(isCurrent())draw('settings')});
        q('.book-hero label').hidden=true;q('[name=archive]').closest('label').hidden=true;
        q('.book-hero small').textContent=`梦的记录 · ${all.length} 场`;
        q('[data-apply]').textContent='保存封面';
      }
      if(top)host.scrollIntoView({block:'start'});
    }
    host.oninput=e=>{
      if(view==='list'&&e.target.type==='search'){search=e.target.value;page=0;results()}
      if(view==='settings'&&e.target.matches('textarea')){if(live||e.target.value.trim())config.prompts[prompt]=e.target.value;else delete config.prompts[prompt]}
    };
    host.onchange=e=>{
      if(!isCurrent())return;
      const f=e.target;
      if(f.hasAttribute('data-d206-day')){day=f.value;page=0;feedback();if(view==='list')results();return}
      if(f.hasAttribute('data-d206-page')){page=Number(f.value);draw('list');return}
      if(view!=='settings')return;
      if(f.hasAttribute('data-d206-auto')){if(live)return automatic(f.checked);try{f.checked=service.setAutomatic(f.checked)}catch{f.checked=!f.checked;shell().toast('未保存自动织梦开关，请重新打开核对。')}}
      if(f.hasAttribute('data-d206-advanced')){config.nsfwEnabled=f.checked;options();return}
      if(f.hasAttribute('data-d206-pin'))config.oneShot=f.value;
      if(f.hasAttribute('data-d206-block'))config.excludedTypes=types.filter(t=>t===f.dataset.d206Block?f.checked:config.excludedTypes.includes(t));
      if(f.hasAttribute('data-d206-weight'))config.multipliers[f.dataset.d206Weight]=Number(f.value);
      if(f.hasAttribute('data-d206-prompt')){prompt=f.value;showPrompt()}
      update();
    };
    host.onclick=async e=>{
      const b=e.target.closest('[data-d206]');if(!b||!isCurrent()||saving)return;e.stopPropagation();
      switch(b.dataset.d206){
        case 'back':revision++;if(view==='list')shell().navigate('visual','overview');else draw(view==='settings'?'list':'settings');break;
        case 'next':page++;draw('list');break;
        case 'prev':page=Math.max(0,page-1);draw('list');break;
        case 'settings':openSettings();break;
        case 'cover':draw('cover');break;
        case 'all':day='';page=0;draw(view,false);break;
        case 'query':service?.query();break;
        case 'generate':
          if(live&&view==='settings'&&!confirm(`将按已保存的规则为 ${day||days[0]} 织梦，可能产生模型费用。继续吗？`))return;
          day=day||days[0];page=0;search='';q('[data-d206-day]').value=day;if(view==='list'){q('[type=search]').value='';results()}service?.start(day);break;
        case 'clear':if(live&&!confirm('保存后将清除当前记忆体这一项织梦规则，恢复内置内容。继续吗？'))return;delete config.prompts[prompt];showPrompt();break;
        case 'reset':for(const f of host.querySelectorAll('[data-d206-weight]')){f.value='1';config.multipliers[f.dataset.d206Weight]=1}update();break;
        case 'save':{
          if(blocked||!weights())return;
          if(live){
            const note=q('[data-d206-save-note]');
            if(Object.values(config.prompts).some(v=>!v.trim())){note.textContent='规则不能为空，请使用恢复默认。';return}
            saving=true;note.textContent='正在保存并核对…';
            const fields=[...host.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled)')];
            fields.forEach(f=>f.disabled=true);
            const result=await service.savePreferences(raw,config);saving=false;
            if(!isCurrent())return;
            if(result==='saved'){draw('list');shell().toast('梦境设置已核对');return}
            fields.forEach(f=>f.disabled=false);feedback();
            blocked=['partial','unknown','conflict','refreshFailed'].includes(result);
            note.textContent=({busy:'任务进行中，请稍后保存。',rejected:'设置未受理，请核对内容与组合。',readFailed:'核对失败，未提交。',refreshFailed:'设置已提交，刷新失败，请重新打开核对。',partial:'已有分项保存，其他结果待核对。请保留输入并重开设置核对。',unknown:'结果未知，请保留输入并重开设置核对。',conflict:'设置已变化，请保留输入并重新打开核对。'})[result];
            update();return;
          }
          try{service.savePreferences(raw,config)}
          catch{return shell().toast('设置已变化或本机存储不可用，请重新打开。')}
          draw('list');shell().toast('梦境设置已保存到本机');break;
        }
      }
    };
    draw('list',false);
    const dispose=service?.subscribe(next=>{
      if(!isCurrent())return;
      const changed=JSON.stringify(next.rows)!==JSON.stringify(status.rows);
      status=next;
      if(live)days=next.available||[];
      if(changed){
        all=[...next.rows,...(live?[]:data.dreams)].sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
      }
      feedback();
      if(view==='list'&&(changed||!q('.d206-item')))results();
    });
    if(dispose)signal?.addEventListener('abort',dispose,{once:true});
  }

  function ruleList(){
    return `<section class="sm-rules"><div class="ex-title"><button data-back>‹ 记忆</button><h2>人格设定</h2></div><div data-rule-content>正在读取规则…</div></section>`;
  }
// 每次挂载只连接一个流程。异步结果只允许更新原面板。
function mountRemoteRules(panel, flow) {
  const host = panel.querySelector('[data-rule-content]');
  if (!host || host.dataset.mounted) return;
  host.dataset.mounted = 'true';
  let model, waiting = false;
  const alive = () => host.isConnected && panel.contains(host);
  function button(parent, label, run, disabled = false) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; b.disabled = disabled;
    b.onclick = run; parent.append(b);
  }
  async function show(request, dialog) {
    if (waiting) return;
    waiting = true;
    host.inert = true;
    if (dialog) dialog.inert = true;
    try {
      const result = await request();
      if (!alive()) return;
      if (dialog && result.phase !== 'ready') {
        dialog.querySelector('[role=status]').textContent = result.message || '操作进行中，请稍后重新读取。';
        dialog.querySelector('[type=submit]').disabled = !result.writable;
        if (!result.writable) paint(result);
        return;
      }
      dialog?.close();
      paint(result);
    } finally {
      waiting = false; host.inert = false;
      if (dialog) dialog.inert = false;
    }
  }
  function edit(row) {
    const d = document.createElement('dialog'); d.className='sm-cite rule-edit';
    d.innerHTML='<form><div class="sm-cite-head"><strong></strong></div><input aria-label="文件名" placeholder="名称.md" required><input type="file" aria-label="从文件导入" accept=".md"><textarea required aria-label="人格指令"></textarea><p role="status"></p><button type="submit" class="pref-save">保存到记忆体</button></form>';
    const [name,file] = d.querySelectorAll('input'), text = d.querySelector('textarea');
    d.querySelector('strong').textContent = row ? '编辑规则' : '新建或导入 Markdown';
    if(flow.simulated)d.querySelector('[type=submit]').textContent='保存到模拟库';
    name.value = row?.id || ''; name.readOnly = !!row; file.hidden = !!row;
    text.value = row?.text || '';
    button(d.querySelector('.sm-cite-head'),'取消',()=>d.close());
    file.onchange = async () => {
      const f = file.files[0]; if (!f) return;
      try { const value = await f.text(); if (file.files[0]===f) {name.value=f.name;text.value=value;} }
      catch { d.querySelector('[role=status]').textContent='无法读取该文件。'; }
    };
    const revision=model.revision;
    d.querySelector('form').onsubmit = e => {
      e.preventDefault();
      show(()=>flow.submit({action:row?'update':'import',name:name.value,content:text.value,revision}),d);
    };
    d.oncancel=e=>{if(waiting)e.preventDefault();};
    d.onclose=()=>d.remove();panel.append(d);d.showModal();
  }
  function paint(result) {
    model=result;
    const note=document.createElement('p');note.className='sm-hint';note.role='status';
    note.textContent=result.message || (result.phase==='busy'?'正在保存，请稍后重新读取。':'启用的规则将在下次注入时使用，不改变当前线程。');
    const actions=document.createElement('div');actions.className='imp197-actions';
    host.replaceChildren(note,actions);
    if(flow.simulated){
      const hint=document.createElement('p');hint.className='sm-hint';
      hint.textContent='快照模拟 · 更改只保存在此浏览器，不修改原始快照或正式库。';
      host.prepend(hint);
    }
    button(actions,'重新读取',()=>show(()=>flow.refresh()));
    button(actions,'新建或导入',()=>edit(),!result.writable);
    for(const row of result.rows){
      const box=document.createElement('div');box.className='rule206 sm-sheet';box.dataset.ruleName=row.id;
      box.innerHTML='<details><summary></summary><div class="sm-body"></div></details><div class="rule-tools"></div>';
      box.querySelector('summary').textContent=row.title+(row.enabled?' · 已启用':' · 已停用');
      box.querySelector('.sm-body').textContent=row.redacted?'正文未包含在快照中。':row.text;
      const tools=box.querySelector('.rule-tools');
      const send=(action,confirmed)=>show(()=>flow.submit({action,confirmed,name:row.id,revision:result.revision}));
      button(tools,'编辑',()=>edit(row),!result.writable||row.redacted);
      button(tools,row.enabled?'停用':'启用',()=>send(row.enabled?'disable':'enable'),!result.writable);
      button(tools,'删除',()=>{if(confirm(`确认从${flow.simulated?'模拟库':'记忆体'}删除「${row.title}」？`))send('delete',true);},!result.writable||row.redacted);
      host.append(box);
    }
  }
  show(()=>flow.refresh());
}


  function pages206(count){
    const max=Math.ceil(count/20);if(max<2)return '';
    return `<div class="ex-pages"><button data-turn="${page-1}" ${page<=1?'disabled':''}>上一页</button><select aria-label="跳转页码" data-page206>${Array.from({length:max},(_,i)=>`<option ${page===i+1?'selected':''} value="${i+1}">${i+1} / ${max}</option>`).join('')}</select><button data-turn="${page+1}" ${page>=max?'disabled':''}>下一页</button></div>`;
  }
  function turn206(n){
    page=recordPage?Math.max(1,Math.min(recordPage.totalPages,Math.floor(n)||1)):n;
    render();(root.querySelector('.st-list-items')||root.querySelector('#sm-stone')?.nextElementSibling||root).scrollIntoView({block:'start'});
  }
  function featurePages(){
    const max=recordPage.totalPages;
    if(!(max>1))return '';
    return `<div class="ex-pages"><button data-turn="${page-1}" ${page<=1?'disabled':''}>上一页</button><input type="number" aria-label="跳转页码" min="1" max="${max}" value="${page}" inputmode="numeric" data-page206><span>/ ${max}</span><button data-turn="${page+1}" ${page>=max?'disabled':''}>下一页</button></div>`;
  }
  function list(){
    if(category==='dreams')return '<div class="dream-host"></div>';
    if(category==='conversations'||category==='notes')return '<div class="sm-reader"></div>';
    if(category==='summaries'||category==='anchors')return experiencePage();
    if(category==='rules')return ruleList();
    const rows=recordPage?.rows??data.features.filter(e=>(!facet||e.category===facet)&&((e.title||'')+' '+(e.text||'')).toLowerCase().includes(query.toLowerCase()));
    const visible=recordPage?rows:rows.slice((page-1)*20,page*20);
    const total=recordPage?recordPage.total:rows.length;
    const facetCount=k=>recordPage?(k?data.facetCounts?.[k]??0:count('features')):(k?data.features.filter(f=>f.category===k).length:data.features.length);
    const items=visible.map(e=>`<div class="st-list-item">${card(e)}</div>`).join('');
    return `<section class="st-list sm-list-features"><button type="button" class="st-back" data-back>← 记忆</button>
      <header class="st-list-head"><h2>${labels.features}${featureHelp}</h2><span data-record-total>${total==null?'':total.toLocaleString()+' 条'}</span></header>
      <div class="sm-facets">${Object.entries({'':'全部',...facets}).map(([k,v])=>`<button data-facet="${k}" aria-pressed="${facet===k}">${v} ${esc(facetCount(k))}</button>`).join('')}</div>
      <label class="st-search"><span>查找</span><input type="search" id="st-search" value="${esc(query)}" placeholder="搜索标题或内容"></label>
      <div data-record-results><div class="st-list-items">${recordStatus()||items||'<p class="st-empty"><span class="st-empty-art" aria-hidden="true"></span>没有找到符合条件的内容。</p>'}</div>${recordPage?featurePages():pages206(rows.length)}</div></section>`;
  }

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
