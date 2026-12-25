// @include workflows/books.js
// @include strata/book-port.js
const bookLocks=new Set();
function mountBooks(host){
  const el=document.createElement('div');host.replaceChildren(el);
  const notes=(data.notes||[]).filter(n=>!n.topicKind||n.topicKind==='standard');
  const topics=new Map((data.notebooks||[]).filter(t=>t.kind==='standard').map(t=>[String(t.id),t]));
  const topicOf=n=>String(n.topicId??'');
  for(const n of notes)if(!topics.has(topicOf(n)))topics.set(topicOf(n),{id:topicOf(n),name:n.topicName||'未分册'});
  const books=[...topics.values()], sealed=n=>n.visibility==='sealed'||topics.get(topicOf(n))?.visibility==='sealed';
  const online=window.MemoryHTTPRoutes,session=online?null:noteSession(memory),signal=routeSignal;
  const owner=data,live=()=>!signal.aborted&&el.isConnected&&owner===data;
  const port=online&&bookPort(online);
  if(online)books.forEach(bookPrefs);
  function replace(next){
    Object.assign(owner,next);
    if(journalPage)Object.assign(journalPage,next);
    notes.splice(0,notes.length,...next.notes.filter(n=>n.topicKind==='standard'));
    books.splice(0,books.length,...next.notebooks.filter(t=>t.kind==='standard'));
    topics.clear();for(const b of books){bookPrefs(b);topics.set(String(b.id),b)}
    book=book?topics.get(String(book.id)):null;
    active=active&&notes.find(n=>n.id===active.id);
  }
  let flow,busy=false,verification=null;
  const resetFlow=()=>{verification=null;flow=createBookWorkflow(memory.id,port,live,replace,bookLocks)};
  if(online)resetFlow();
  const draft=n=>sealed(n)?null:session?.current(n).draft;
  let editor,readY=0,listY=0;
  const title=n=>sealed(n)?'已封存笔记':draft(n)?.title||n.title||'未命名笔记';
  let view='shelf',book=null,active=null,term='',page=0,leaf=0,whole=false,notice='';
  const count=12;
  const btn=(op,label,off=false)=>`<button type="button" data-b191="${esc(op)}" ${off?'disabled':''}>${esc(label)}</button>`;
  const date=n=>[n.date,n.time].filter(Boolean).join(' · ')||'日期未记录';
  const sub=s=>`<small>${esc(s)}</small>`;
  const row=(op,name,info)=>`<button class="b191-row" type="button" data-b191="${op}">${op.startsWith('book:')?cover(books[+op.slice(5)]):''}<span>${esc(name)}${sub(info)}</span><i aria-hidden="true">›</i></button>`;
  const bookName=n=>topics.get(topicOf(n))?.name||n.topicName;
  const list=()=>notes.filter(n=>{
    if(book&&topicOf(n)!==String(book.id))return false;
    if(!term.trim())return true;
    const hay=sealed(n)?['已封存笔记',n.date,bookName(n)]:[title(n),draft(n)?.text??n.text,n.date,bookName(n),...(Array.isArray(n.tags)?n.tags:[])];
    return hay.join(' ').toLowerCase().includes(term.trim().toLowerCase());
  }).reverse();
  // 仅输出受控标签；不解析 HTML，不远程加载图片，不允许相对地址或脚本协议。
  function inline(source){
    const token=/`([^`\n]+)`|(!?)\[([^\]\n]{1,256})\]\(([^\s()]{1,2048})\)|\*\*([^*\n]+)\*\*|~~([^~\n]+)~~|\*([^*\n]+)\*/g;
    let out='',last=0;
    for(const m of source.matchAll(token)){
      out+=esc(source.slice(last,m.index));last=m.index+m[0].length;
      if(m[1])out+=`<code>${esc(m[1])}</code>`;
      else if(m[4]){
        const src=m[2]&&(online?flow.image(active.topicId,m[4]):session?.image(active,m[4]));
        if(src){out+=`<img src="${esc(src)}" alt="${esc(m[3])}">`;continue}
        let href='';try{const u=new URL(m[4]);if(/^https?:$/.test(u.protocol)&&!u.username&&!u.password)href=u.href}catch{}
        const label=esc((m[2]?'图片 · ':'')+m[3]);
        out+=href?`<a href="${esc(href)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${label}</a>`:label;
      }else if(m[5])out+=`<strong>${esc(m[5])}</strong>`;
      else if(m[6])out+=`<del>${esc(m[6])}</del>`;
      else out+=`<em>${esc(m[7])}</em>`;
    }
    return out+esc(source.slice(last));
  }
  function pagesOf(text){
    const pages=[''],limit=el.clientWidth>=580?950:490;
    let used=0,fence='',listTag='';
    const close=()=>{if(listTag)pages[pages.length-1]+=`</${listTag}>`;listTag=''};
    function put(s,tag,listType=''){
      const chars=Array.from(s);
      for(let i=0;i<Math.max(1,chars.length);){
        let end=Math.min(chars.length,i+limit);
        if(end<chars.length)for(let j=end-1;j>i+limit*.6;j--)if(/[。！？；.!? ]/.test(chars[j])){end=j+1;break}
        const chunk=chars.slice(i,end).join(''),cost=Math.max(22,end-i);
        if(used&&used+cost>limit&&!whole){close();pages.push('');used=0}
        if(listType!==listTag){close();if(listType){listTag=listType;pages[pages.length-1]+=`<${listTag}>`}}
        pages[pages.length-1]+=tag==='hr'?'<hr>':tag==='pre'?`<pre>${esc(chunk)||' '}</pre>`:`<${tag}>${inline(chunk)}</${tag}>`;
        used+=cost;i=end||1;
      }
    }
    for(const line of String(text||'').replace(/\r\n?/g,'\n').split('\n')){
      const mark=line.match(/^\s*(```|~~~)/);
      if(mark&&(!fence||fence===mark[1])){close();fence=fence?'':mark[1];continue}
      if(fence){put(line,'pre');continue}
      if(!line.trim()){close();continue}
      const h=line.match(/^(#{1,6})\s+(.+)/),li=line.match(/^\s*([-+*]|\d+[.)])\s+(.+)/);
      if(h)put(h[2],'h'+Math.min(6,h[1].length+2));
      else if(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line))put('','hr');
      else if(li)put(li[2],'li',/^\d/.test(li[1])?'ol':'ul');
      else if(/^>/.test(line))put(line.replace(/^>\s?/,''),'blockquote');
      else put(line,'p');
    }
    close();return pages;
  }
  function pager(name,index,total){
    if(total<=1)return '';
    return `<nav aria-label="${name==='leaf'?'正文':'目录'}分页">${btn(name+'-','‹ 上一页',index===0)}<label><select aria-label="跳页" data-b191-page="${name}">${Array.from({length:total},(_,i)=>`<option value="${i}" ${index===i?'selected':''}>${i+1}</option>`).join('')}</select> / ${total}</label>${btn(name+'+','下一页 ›',index===total-1)}</nav>`;
  }
  function sealPanel(kind,id){
    if(online){
      const parent=kind==='book'?book:topics.get(topicOf(active));
      return `<section class="sm-sheet"><h3>${kind==='book'?'此本':'此篇'}已封存</h3><p>封存只在界面隐藏内容，并非加密或限制访问。</p>${kind!=='book'&&parent?.visibility==='sealed'?'请先从书架解除本册封存。':kind!=='book'&&parent?.isArchived?'请先恢复归档本。':btn('unseal','解除封存')}</section>`;
    }
    if(!session)return '<p>已封存，快照不含封存正文。</p>';
    const pending=session.pending(id,kind);
    return `<section class="sm-sheet"><h3>${kind==='book'?'此本':'此篇'}已封存</h3><p>快照不含封存正文。只在本机记录解除封存的意向，不会解锁或修改原笔记。</p>${btn('unseal',pending?'撤销解除封存草稿':'解除封存 · 本机草稿')}</section>`;
  }
  function catalogue(){
    const rows=list(),total=Math.ceil(rows.length/count);
    page=Math.max(0,Math.min(page,total-1));
    return rows.slice(page*count,(page+1)*count).map(n=>row('read:'+notes.indexOf(n),title(n),[book?'':bookName(n),date(n),sealed(n)?'封存':draft(n)?'本机草稿':''].filter(Boolean).join(' · '))).join('')+pager('page',page,total)||'<p class="sm-hint">暂无匹配的笔记</p>';
  }
  function reading(){
    const n=active;
    if(online&&view==='edit')return `<form><p>${n.id?'编辑笔记':'写笔记'} · ${esc(bookName(n))}</p><label>标题<input required maxlength="300" name="title" value="${esc(n.title)}"></label><label>正文 · Markdown<textarea required name="text" rows="13">${esc(n.text)}</textarea></label>
      <label>插入图片<input data-note-image type="file" accept="image/png,image/jpeg,image/webp"></label>
      <small>每张最多 20 MB · 图片独立上传，取消编辑不会删除已上传的图片。</small>
      <div data-note-preview></div><nav>${btn('cancel','取消')}<button type="submit">保存笔记</button></nav></form>`;
    if(sealed(n))return sealPanel('sealed',n.id);
    const d=draft(n),rows=list().filter(r=>!sealed(r)),index=rows.indexOf(n);
    const error=session?.current(n).error;
    if(error)notice=error;
    if(view==='edit')return `<form><p>编辑本机草稿 · 不写入原笔记</p><label>标题<input required maxlength="300" name="title" value="${esc(title(n))}"></label><label>正文 · Markdown<textarea name="text" rows="13">${esc(d?.text??n.text)}</textarea></label>
      <label>插入本机图片<input data-note-image type="file" accept="image/png,image/jpeg,image/webp"></label>
      <small>每张最多 2 MB · 插图单独保存在本机，取消编辑或删稿不会清除图片。</small>
      <div data-note-preview></div><nav>${btn('cancel','取消')}<button type="submit">保存本机草稿</button></nav></form>`;
    const pages=pagesOf(d?.text??n.text);leaf=Math.max(0,Math.min(leaf,pages.length-1));
    const tags=Array.isArray(n.tags)?n.tags.filter(t=>typeof t==='string'&&t.trim()).map(t=>'#'+t.trim().replace(/^#/,'')):[];
    return `<article class="sm-sheet"><h3>${esc(title(n))}</h3>${sub([bookName(n),date(n),n.revision?'原稿 v'+n.revision:'',d?'本机草稿':''].filter(Boolean).join(' · '))}${tags.length?sub(tags.join('  ')):''}${d&&d.revision!==n.revision?'<p>原稿版本已变更，请核对本机草稿。</p>':''}<div class="b191-md">${pages[leaf]||'暂无正文'}</div>${pager('leaf',leaf,pages.length)}<div class="b191-tools">${whole||pages.length>1?btn('whole',whole?'分页阅读':'阅读全文'):''}${online&&!topics.get(topicOf(n))?.isArchived?btn('edit','编辑')+btn('seal','封存此篇'):''}${d?btn('reset','删除草稿'):''}${session&&!error?btn('edit','编辑本机草稿'):''}</div></article><nav>${btn('prev','‹ 上一篇',index<=0)}${sub(index>=0?`${index+1} / ${rows.length} 篇`:'不在当前搜索结果中')}${btn('next','下一篇 ›',index<0||index===rows.length-1)}</nav>`;
  }
  function draw(top=false){
    const back=view==='settings'?'取消':view==='shelf'?'记忆':view==='edit'?(active.id?'阅读':'目录'):view==='read'?'目录':'书架';
    const head=view==='settings'?'笔记本设置':view==='create'?'新建笔记本':view==='shelf'?'笔记':view==='edit'?'编辑':book?.name||'全部笔记';
    let body='';
    if(view==='shelf'){
      const renderBook=b=>row('book:'+books.indexOf(b),b.name||'未命名笔记本',[`${notes.filter(n=>topicOf(n)===String(b.id)).length} 篇`,b.visibility==='sealed'?'已封存':'',b.local197?'本机草稿':'',b.isDefault?'默认本':''].filter(Boolean).join(' · '));
      const archives=books.filter(b=>b.isArchived);
      body=row('all','全部笔记',`${notes.length} 篇 · 跨本检索`)+books.filter(b=>!b.isArchived).map(renderBook).join('');
      if(archives.length)body+=`<details class="book-archives" ${book?.isArchived?'open':''}><summary>已归档 · ${archives.length} 本</summary>${archives.map(renderBook).join('')}</details>`;
      if(online)body+=`<div class="b191-tools">${btn('create','新建笔记本')}</div>`;
      if(!books.length)body+='<p class="sm-hint">暂无普通笔记本</p>';
    }else if(view==='catalogue')body=book?.visibility==='sealed'?sealPanel('book',book.id):`<input type="search" aria-label="检索笔记" placeholder="搜索标题、正文或日期" value="${esc(term)}"><div class="b191-results">${catalogue()}</div>`;
    else if(view==='create')body=`<form><label>笔记本名称<input name="name" required maxlength="120"></label><nav>${btn('back','取消')}<button type="submit">新建笔记本</button></nav></form>`;
    else if(view!=='settings')body=reading();
    if(online&&view==='catalogue'&&book?.visibility==='visible')body+=`<div class="b191-tools">${book.isArchived?'':btn('write','写笔记')}${btn('seal','封存此本')}</div>`;
    el.innerHTML=`<section class="b191"><header>${btn('back','‹ '+back)}${view==='catalogue'&&book?cover(book):''}<h2>${esc(head)}</h2>${(session||online&&book?.visibility==='visible')&&view==='catalogue'&&book?.kind==='standard'?btn('settings','设置'):''}</header><small role="status">${esc(notice)}</small>${body}</section>`;
    notice='';if(top)el.scrollIntoView({block:'start'});
    if(view==='settings'){
      const archived=!!book.isArchived;
      bookSettings(el,book,books,message=>{
        if(online){bookPrefs(book);view='catalogue';notice=message;draw(true);return}
        view='catalogue';notice=archived===!!book.isArchived?'本机设置已保存。':book.isArchived?'已归档，仍可在书架中查看。':'已恢复到记忆首页。';draw(true);
      },online?saveTopic:null);return;
    }
    if(view==='edit'){
      el.querySelector('form nav').before(el.querySelector('[role=status]'));
      preview(el.querySelector('textarea').value);
    }
    if(session)mountImports({el,view,book,active});
  }
  function status(text){el.querySelector('[role=status]').textContent=text}
  function preview(text){
    const panel=el.querySelector('[data-note-preview]'),urls=online?[...text.matchAll(/!\[[^\]\n]*\]\(([^\s()]+)\)/g)].map(m=>flow.image(active.topicId,m[1])).filter(Boolean):session.preview(active,text);
    if(panel.urls===urls)return;
    panel.urls=urls;
    panel.innerHTML=urls.map(src=>`<img src="${esc(src)}" alt="笔记插图">`).join('');
  }
  async function insert(input){
    const form=input.form,file=input.files[0];if(!file)return;
    const live=()=>form.isConnected&&!signal.aborted&&el.contains(form);
    const text=form.elements.text,submit=form.querySelector('[type=submit]');
    input.value='';input.disabled=submit.disabled=text.readOnly=true;status(online?'正在上传图片…':'正在保存本机图片…');
    const result=online?await run({kind:'image',key:active.topicId,file}):await editor.insert(file,live);if(!live()||result.stale)return;
    input.disabled=submit.disabled=text.readOnly=false;
    if(result.error)return status(result.error);
    text.setRangeText(result.markdown,text.selectionStart,text.selectionStart,'end');
    preview(text.value);status(online?'图片已上传，正文尚未保存。':'图片已存本机，正文尚未保存。');text.focus();
  }
  async function run(intent){
    if(busy)return {error:'正在提交，请稍候。'};
    busy=true;el.inert=true;
    try{return await flow.commit(intent)}finally{busy=false;el.inert=false}
  }
  async function saveTopic(change,cover){
    const result=await run({kind:'topic',key:book.id,updatedAt:book.updatedAt,change,cover});
    return live()?result:{stale:true};
  }
  async function submit(intent){
    status('正在核对…');
    const result=await run(intent);if(!live()||result.stale)return;
    if(result.error){
      status(result.error);
      if(result.verify&&!verification){
        verification=intent;
        for(const field of el.querySelectorAll('form input,form textarea'))field.readOnly=true;
        for(const field of el.querySelectorAll('[type=submit],[data-note-image],[data-b191="seal"],[data-b191="unseal"]'))field.disabled=true;
        el.querySelector('[role=status]').insertAdjacentHTML('afterend',btn('verify','重新核对'));
      }
      return;
    }
    const editing=view==='edit';
    if(result.kind==='note'){
      active=notes.find(n=>n.id===result.key);view='read';
      const index=list().indexOf(active);if(index>=0)page=Math.floor(index/count);
    }else{book=topics.get(String(result.key));view='catalogue'}
    resetFlow();notice='已保存并核对。';draw(!editing);if(editing)window.scrollTo(0,readY);
  }
  const noteIntent=change=>({kind:'note',key:active.id,topicId:active.topicId,revision:active.revision,change});
  el.onsubmit=e=>{
    e.preventDefault();e.stopPropagation();if(signal.aborted||busy||verification)return;
    if(online&&view==='create')return submit({kind:'topic',change:{name:e.target.elements.namedItem('name').value.trim(),kind:'standard'}});
    if(view!=='edit')return;
    if(online)return submit(noteIntent({title:e.target.elements.title.value,body:e.target.elements.text.value,topicId:active.topicId,visibility:'visible'}));
    const form=e.target,result=editor.save(Object.fromEntries(new FormData(form)));
    if(result.verify){
      form.elements.title.readOnly=form.elements.text.readOnly=true;
      form.querySelector('[data-note-image]').disabled=true;
      form.querySelector('[type=submit]').textContent='重新核对';
    }
    if(result.error)return status(result.error);
    notice='本机草稿已保存，原稿未改动。';view='read';draw();window.scrollTo(0,readY);
  };
  el.oninput=e=>{if(view==='edit'&&e.target.name==='text')preview(e.target.value);if(e.target.type==='search'&&!e.isComposing){term=e.target.value;page=0;el.querySelector('.b191-results').innerHTML=catalogue()}};
  el.onchange=e=>{if(e.target.matches('[data-note-image]'))return insert(e.target);const name=e.target.dataset.b191Page;if(!name)return;if(name==='leaf')leaf=Number(e.target.value);else page=Number(e.target.value);draw(true)};
  el.onclick=e=>{
    const button=e.target.closest('button[data-b191]');if(!button)return;e.stopPropagation();
    const [op,id]=button.dataset.b191.split(':');
    if(op==='back'&&view==='shelf'){shell().navigate('visual','overview');return}
    const from=view;
    if(online){
      if(!live()||busy)return;
      if(op==='verify')return submit(verification);
      if(verification){
        if(!['back','cancel'].includes(op))return status('请先核对结果，或返回目录检查。');
        resetFlow();view='shelf';book=active=null;draw(true);return;
      }
      if(op==='seal'||op==='unseal'){
        const topic=view==='catalogue',visibility=op==='seal'?'sealed':'visible';
        const target=topic?book.name:title(active);
        if(!confirm(`${op==='seal'?'封存':'解除封存'}「${target}」？${topic?'此操作影响整本。':''}封存仅隐藏展示，不加密，也不限制资源访问。`))return;
        return submit(topic?{kind:'topic',key:book.id,updatedAt:book.updatedAt,change:{visibility}}:noteIntent({visibility}));
      }
      if(op==='create'){view='create';draw(true);return}
      if(op==='write'){listY=window.scrollY;readY=0;leaf=0;active={topicId:book.id,title:'',text:''};view='edit';draw(true);return}
      if((op==='back'||op==='cancel')&&view==='edit'&&!active.id){view='catalogue';draw();window.scrollTo(0,listY);return}
      if(op==='back'&&view==='settings')resetFlow();
    }
    if(op==='back')view=view==='edit'?'read':view==='read'||view==='settings'?'catalogue':'shelf';
    else if(op==='settings'&&book)view='settings';
    else if(op==='all'||op==='book'){book=op==='all'?null:books[Number(id)];active=null;view='catalogue';page=0;term=''}
    else if(op==='read'){listY=window.scrollY;active=notes[Number(id)];session?.reopen(active);leaf=0;view='read'}
    else if(op==='edit'){readY=window.scrollY;editor=session?.editor(active);view='edit'}
    else if(op==='cancel')view='read';
    else if(op==='whole'){whole=!whole;leaf=0}
    else if(op==='page+'||op==='page-')page+=op==='page+'?1:-1;
    else if(op==='leaf+'||op==='leaf-')leaf+=op==='leaf+'?1:-1;
    else if(op==='prev'||op==='next'){
      const all=list(),rows=all.filter(n=>!sealed(n));const target=rows[rows.indexOf(active)+(op==='next'?1:-1)];if(!target)return;
      active=target;session?.reopen(active);leaf=0;page=Math.floor(all.indexOf(active)/count);
    }else if(op==='reset'){
      if(!confirm('只删除本机草稿，恢复查看快照原稿？'))return;
      const result=session.editor(active).save(null);
      if(result.error)return status(result.error);
      leaf=0;
    }else if(op==='unseal'){
      notice=view==='catalogue'?session.toggle(book.id,'book'):session.toggle(active.id,'sealed');
    }else return;
    if(from==='edit'||(from==='read'&&view==='catalogue')){
      draw();window.scrollTo(0,from==='edit'?readY:listY);return;
    }
    draw(true);
  };
  if(bookTarget!==null&&books[+bookTarget]){book=books[+bookTarget];view='catalogue';}bookTarget=null;
  draw();
}
