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
