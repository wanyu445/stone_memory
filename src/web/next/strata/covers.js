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
