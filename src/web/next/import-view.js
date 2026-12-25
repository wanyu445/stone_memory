// @include import-port.js
// @include workflows/imports.js
function mountFileImports(el,m,block,signal){
  const root=document.createElement('div');el.append(root);
  root.style.overflowWrap='anywhere';
  const line=text=>`<div class="pref-field"><span>${esc(text)}</span></div>`;
  if(!window.MemoryHTTPRoutes?.importFile||m.local){
    root.innerHTML=block('文件导入',line('文件预览、导入和撤回需要正式服务，快照不会写入。'));return;
  }
  const target=`${m.label}（${m.id}）`;
  const button=(action,title,disabled=false)=>`<button type="button" class="pref-field" data-import="${action}" ${disabled?'disabled':''}>${esc(title)}</button>`;
  const states={ready:'待确认',submitted:'已提交',unknown:'结果未知，勿重复导入',skipped:'未提交，请重新选择',invalid:'未能识别，请检查文件',expired:'预览失效，请重新选择',rejected:'提交被拒绝，请重新选择'};
  function fileRow(f,i){
    const p=f.preview;
    let html=line(f.name+' · '+states[f.state]);
    if(f.state==='ready'){
      html+=line(`${p.format||'对话'} · 原始 ${p.totalRows} 条，识别 ${p.valid} 条，过滤 ${(p.invalid||0)+(p.filtered||0)} 条 · ${p.firstDate||'—'} 至 ${p.lastDate||'—'}`);
      html+='<div style="max-height:32vh;overflow:auto">'+p.rows.map(r=>`<div class="pref-field"><span><small>${esc(r.timestamp)} · ${esc(r.role)}</small><br>${esc(r.context)}</span></div>`).join('')+'</div>';
      if(p.totalPages>1)html+=`<div style="display:flex;align-items:center;white-space:nowrap">${button('prev','上一页',p.page<=1)}<small>${p.page} / ${p.totalPages}</small>${button('next','下一页',p.page>=p.totalPages)}</div>`;
    }
    if(!['submitted','unknown'].includes(f.state))html+=button('remove','移出本次选择');
    return `<article data-index="${i}">${html}</article>`;
  }
  function batchRow(b,i,locked){
    const dates=b.sourceDates||[],active=b.status==='applied';
    const actions=active?`<div style="display:flex">${button('again','重导',locked)}${button('revert','撤回…',locked)}</div>`:'';
    return `<article data-index="${i}"><div class="pref-field"><span>${esc(b.sourceName)} · ${active?'已应用':b.status==='reverted'?'已撤回':'未核实'}<br><small>${esc(b.id)}<br>新增 ${Number(b.inserted)} 条 · 重复 ${Number(b.duplicates)} 条<br>${esc(dates[0]||'—')} 至 ${esc(dates.at(-1)||'—')}</small></span></div>${actions}</article>`;
  }
  function receipt(r){
    const text=r.kind==='revert'?`撤回 ${r.removed} 条，原始备份保留`:`${r.name} · 新增 ${r.inserted} 条，重复 ${r.duplicates} 条`;
    return line(`${r.verified?'已核对':'待核对'} · ${r.id} · ${text}${r.kind==='again'?'。已有摘要不会自动重新生成。':''}`);
  }
  root.innerHTML=block('导入对话文件',line('目标：'+target)+'<input hidden multiple type="file" accept=".json,.jsonl,.db,.sqlite,.sqlite3">'+button('choose','选择文件，可多选')+'<div data-files></div>','支持 JSON、JSONL 和 SQLite。只补充历史对话，不会接续窗口。')+
    '<p role="status" class="shell-note"></p><div data-receipts></div>'+block('导入历史',button('refresh','刷新历史')+'<div data-history></div>','撤回只移除该批次新增的对话，保留原始备份。已生成摘要或正在生成的日期不能撤回。');
  const q=s=>root.querySelector(s),input=q('input');
  const port=fileImportPort(m.id,window.MemoryHTTPRoutes.importFile,MemoryAPI.invalidate,signal);
  const flow=fileImportFlow(m.id,port,signal,({files,inventory,busy,notice,receipts,locked,count})=>{
    root.inert=busy;root.setAttribute('aria-busy',String(busy));q('[role=status]').textContent=notice;
    q('[data-files]').innerHTML=files.map(fileRow).join('')+(count?button('apply',`确认导入 ${count} 个文件`,locked):'');
    q('[data-receipts]').innerHTML=receipts.length?block('本次结果',receipts.map(receipt).join('')):'';
    q('[data-history]').innerHTML=inventory?line(`库内共 ${inventory.messages} 条对话 · ${inventory.dates} 天`)+(inventory.batches.map((b,i)=>batchRow(b,i,locked)).join('')||line('暂无导入批次')):'';
    root.onclick=e=>{
      const action=e.target.closest('[data-import]')?.dataset.import;if(!action||busy)return;
      const i=e.target.closest('article')?.dataset.index,f=files[i];
      switch(action){
        case 'refresh':return flow.refresh();
        case 'choose':return input.click();
        case 'remove':return flow.remove(f);
        case 'prev':case 'next':return flow.page(f,f.preview.page+(action==='prev'?-1:1));
        case 'apply':
          if(confirm(`将以下文件导入 ${target}？只补充新对话。\n`+files.filter(x=>x.state==='ready').map(x=>x.name).join('\n')))flow.apply();
          return;
        case 'again':case 'revert':{
          const b=inventory.batches[i];
          return flow.history(action,b,preview=>confirm(`${target} · ${b.sourceName} · ${b.id}\n`+(preview?`撤回该批次新增的 ${preview.remainingMessages} 条对话？原始备份会保留。`:'从原始备份重导？只补充新对话，不替换原文，已有摘要不会自动重新生成。')));
        }
      }
    };
  });
  input.onchange=()=>{const files=Array.from(input.files);input.value='';if(files.length)flow.add(files)};
  flow.refresh();
}
