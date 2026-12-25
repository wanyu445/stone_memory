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
