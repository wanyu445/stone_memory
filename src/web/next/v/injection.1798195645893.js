(() => {
  'use strict';
  const defaults = {summaryLimit:200, minImportance:0, characterBudget:40000};
  const valid = s => Object.keys(defaults).every(k => Number.isSafeInteger(s?.[k]) && s[k]>=0 && s[k]<=(k==='minImportance'?5:999999999));
  const text = v => typeof v==='string' ? v.trim() : '';
  const fmt = n => n.toLocaleString('zh-CN');
  const intro='<memory_context>\n以下是过去对话中的记忆与用户指定保留的原文，作为背景理解，不需要逐条回应。\n', end='\n</memory_context>';
  const boundary='本机快照模拟，不代表实际发送内容。仅含已启用且未脱敏的规则与可见经历；不读取常驻原文、近期对话、笔记、特征或宿主提示。';
  function snapshot(data){
    const rules=[], rows=[];
    let missing=0, hidden=0;
    for(const r of data.rules||[]){
      if(!r.enabled)continue;
      if(r.redacted||!text(r.text)){missing++;continue;}
      rules.push({role:'system',content:`<!-- stmem-rule: ${text(r.title).replaceAll('--','—')} -->\n${r.text}`});
    }
    for(const e of data.events||[]){
      if(e.kind!=='summaries')continue;
      if(e.summaryMode==='hidden'){hidden++;continue;}
      const content=e.summaryMode==='coarse'&&!e.manualProtected?e.coarseSummary:e.text;
      if(e.redacted||!text(content)||!['daily','coarse'].includes(e.summaryMode)){missing++;continue;}
      rows.push({id:e.id,stamp:`${e.date} ${e.time||''}`,importance:Number(e.importance)||0,
        fixed:!!(e.eventAnchor||e.retainAnchor),retain:!!e.retainAnchor,content:`${e.date||''}\n${content}`});
    }
    rows.sort((a,b)=>a.stamp.localeCompare(b.stamp));
    return {rules,rows,hidden,missing};
  }
  function simulate({rules,rows,hidden,missing},settings){
    const {summaryLimit,minImportance,characterBudget}=settings;
    const fixed=rows.filter(r=>r.fixed), keep=new Set(fixed);
    let characters=rules.reduce((n,r)=>n+r.content.length,0);
    const cost=r=>r.content.length+(keep.size?2:intro.length+end.length);
    if(fixed.length)characters+=intro.length+end.length+fixed.reduce((n,r)=>n+r.content.length,0)+2*(fixed.length-1);
    const blocked=!!characterBudget&&characters>characterBudget;
    // 预留保护项后从新到旧取连续的普通经历，不跳过较长的新经历去填旧条目。
    for(let i=rows.length-1;i>=0&&!blocked;i--){
      const r=rows[i];
      if(r.fixed||r.importance<minImportance)continue;
      if((summaryLimit&&keep.size>=summaryLimit)||(characterBudget&&characters+cost(r)>characterBudget))break;
      characters+=cost(r);keep.add(r);
    }
    const selected=rows.filter(r=>keep.has(r)),messages=rules.slice();
    if(selected.length)messages.push({role:'system',content:intro+selected.map(r=>r.content).join('\n\n')+end});
    return {blocked,messages,references:selected.map(r=>r.id),settings,stats:{characters,rules:rules.length,summaries:keep.size,protectedCount:fixed.length,retainedMessages:0,unresolvedRetain:fixed.filter(r=>r.retain).length,hidden,missing}};
  }
  function markdown(pack){
    return ['# 记忆包 · 快照模拟',pack.label,pack.snapshotAt||'',boundary,...pack.messages.map((m,i)=>{
      const fence='`'.repeat(Math.max(3,...Array.from(m.content.matchAll(/`+/g),v=>v[0].length+1)));
      return `## ${i<pack.stats.rules?'规则 '+(i+1):'经历'} · system\n\n${fence}text\n${m.content}\n${fence}`;
    })].filter(Boolean).join('\n\n')+'\n';
  }
  window.InjectionPage=function(host,{memory,data,back,toast}){
    const root=document.createElement('section');root.className='inj-page';host.replaceChildren(root);
    root.innerHTML=`<header><button type="button" aria-label="返回" data-back>‹</button><h2>记忆注入</h2></header>`;
    const q=s=>root.querySelector(s),id=memory?.id;
    q('[data-back]').onclick=()=>back();
    const sourceId=data?.memoryId||data?.threadId;
    if(!id||!Array.isArray(data?.events)||(sourceId&&sourceId!==id)){
      root.insertAdjacentHTML('beforeend','<p>当前记忆体暂无可用快照，无法模拟注入。</p>');return;
    }
    const key=MemoryStore.keys(id).injection,source=snapshot(data);
    let saved={...defaults},unavailable=false;
    try{const s=JSON.parse(MemoryStore.getItem(key));if(valid(s))for(const k in defaults)saved[k]=s[k];}catch{unavailable=true;}
    root.insertAdjacentHTML('beforeend',`<h3>注入概览 · 快照模拟</h3>
      <div class="inj-group"><div class="inj-count"><strong>—</strong> 字符<small></small></div>
      <div class="inj-stats"><span>人格与规则<b></b></span><span>记忆经历<b></b></span><span>其中常驻<b></b></span></div></div>
      <p data-info></p><h3>注入范围</h3>
      <div class="inj-group">
      <label>经历数量上限<input name="summaryLimit" type="number" min="0" max="999999999" step="1" inputmode="numeric" placeholder="不限"></label>
      <label class="inj-level"><span>最低重要度<output></output></span><input name="minImportance" type="range" min="0" max="5" step="1"></label>
      <label>字符预算<input name="characterBudget" type="number" min="0" max="999999999" step="1" inputmode="numeric" placeholder="不限"></label></div>
      <p>留空或 0 表示不限。优先保留规则与常驻经历，再从最近的经历中选取。按字符计，不是模型 token。</p>
      <div role="status"></div><div class="inj-actions"><button data-reset>恢复默认</button><button data-save>保存到本机</button></div>
      <h3>预览与导出</h3><div class="inj-group"><details><summary>查看模拟注入内容</summary><pre tabindex="0"></pre></details>
      <button data-format="md">导出 Markdown<span>.md　›</span></button><button data-format="json">导出 JSON<span>.json　›</span></button></div>
      <p>导出使用当前预览，无需先保存。文件含私人记忆，请谨慎分享。保存仅影响此浏览器的模拟，不修改网关或线程。</p>`);
    const fields=Object.keys(defaults).map(k=>q(`[name=${k}]`)),status=q('[role=status]'),details=q('details');
    const label=text(data.label)||text(memory.label)||'记忆体';
    let plan;
    function preview(){q('pre').textContent=details.open&&plan?plan.messages.map(m=>m.content).join('\n\n'):'';}
    details.ontoggle=preview;
    function update(){
      const s=Object.fromEntries(fields.map(f=>[f.name,f.validity.badInput?NaN:Number(f.value)]));
      plan=valid(s)?simulate(source,s):null;
      const t=plan?.stats,ok=plan&&!plan.blocked,canExport=ok&&plan.messages.length>0;
      q('output').textContent=s.minImportance?`${s.minImportance} 及以上`:'不限';
      q('strong').textContent=t?fmt(t.characters):'—';
      q('.inj-count small').textContent=plan?.blocked?'保护项所需':s.characterBudget>0?` / ${fmt(s.characterBudget)}`:'';
      root.querySelectorAll('.inj-stats b').forEach((b,i)=>b.textContent=t?[`${t.rules} 份`,`${fmt(t.summaries)} 则`,`${fmt(t.protectedCount)} 则`][i]:'—');
      q('[data-info]').textContent=label+' · '+boundary+(source.hidden?` 已排除 ${source.hidden} 则隐藏经历。`:'')+(source.missing?` 另跳过 ${source.missing} 项脱敏或缺失内容。`:'')+(t?.unresolvedRetain?` ${t.unresolvedRetain} 处原文锚点仅保留经历。`:'');
      status.textContent=!plan?'请填写 0 至 999999999 之间的整数。':plan.blocked?'预算不足以容纳规则和常驻经历，请提高预算。':!canExport?'当前范围没有可导出的内容。':unavailable?'未能读取本机策略，现使用默认值。':Object.keys(s).some(k=>s[k]!==saved[k])?'预览已更新 · 尚未保存':'';
      q('[data-save]').disabled=!ok;
      root.querySelectorAll('[data-format]').forEach(b=>b.disabled=!canExport);
      if(!canExport)details.open=false;
      q('summary').setAttribute('aria-disabled',String(!canExport));preview();
    }
    function load(s){for(const f of fields)f.value=f.type==='range'?s[f.name]:s[f.name]||'';update();}
    q('summary').onclick=e=>{if(e.currentTarget.getAttribute('aria-disabled')==='true')e.preventDefault();};
    root.oninput=update;
    q('[data-reset]').onclick=()=>load(defaults);
    q('[data-save]').onclick=()=>{
      if(!plan||plan.blocked)return;
      try{MemoryStore.setItem(key,JSON.stringify(plan.settings));}catch{status.textContent='浏览器存储不可用，策略未保存。';return;}
      saved=plan.settings;unavailable=false;status.textContent='已保存到本机，正式注入策略未改变。';toast?.('已保存本机模拟策略');
    };
    for(const b of root.querySelectorAll('[data-format]'))b.onclick=()=>{
      if(!plan||plan.blocked||!plan.messages.length)return;
      const ext=b.dataset.format,pack={schema:'sm-snapshot-preview-v1',simulation:true,notice:boundary,memoryId:id,label,snapshotAt:data.snapshotAt||null,...plan};
      const blob=new Blob([ext==='md'?markdown(pack):JSON.stringify(pack,null,2)],{type:(ext==='md'?'text/markdown':'application/json')+';charset=utf-8'});
      const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=label.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,60)+'-模拟记忆包.'+ext;
      document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
    };
    load(saved);
  };
})();
