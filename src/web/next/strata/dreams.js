// @include dream-http.js
// @include workflows/live-dreams.js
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
