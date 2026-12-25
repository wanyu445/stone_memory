// 词面共现不是推断依据。摘要用当前可读正文，原文计数只认导出索引。
function createEvidenceWorkflow({events,features,termDays={},conversations}){
  const fold=s=>String(s||'').trim().toLowerCase();
  const dates=new Set(conversations.map(d=>d.date));
  const index=new Map(Object.entries(termDays).map(([t,v])=>[fold(t),v]));
  function lookup(value){
    const key=fold(value);
    const matches=row=>key&&fold(row.text).includes(key);
    const summaries=events.filter(e=>e.kind==='summaries'&&matches(e)).sort((a,b)=>b.date.localeCompare(a.date)||String(b.time||'').localeCompare(String(a.time||'')));
    const facts=features.filter(matches);
    const days=Object.entries(key&&index.get(key)||{}).filter(([date,n])=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isSafeInteger(n)&&n>0)
      .map(([date,count])=>({date,count,available:dates.has(date)})).sort((a,b)=>b.date.localeCompare(a.date));
    return {summaries,facts,days};
  }
  function terms(row,topics){
    return topics.filter(t=>fold(t)&&fold(row.text).includes(fold(t))).slice(0,3);
  }
  return {lookup,terms};
}
