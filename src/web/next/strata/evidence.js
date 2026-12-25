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
