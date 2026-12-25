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
