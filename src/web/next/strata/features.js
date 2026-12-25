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
