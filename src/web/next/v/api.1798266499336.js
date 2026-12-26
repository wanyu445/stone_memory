// 单记忆体 ZIP：只读取指定快照和本机隔离键，不拷贝全局配置、模型服务商或认证数据。
window.SnapshotBackup=(()=>{
  'use strict';
  const pick=(obj,fields)=>Object.fromEntries(fields.split(' ').filter(k=>Object.hasOwn(obj||{},k)).map(k=>[k,obj[k]]));
  // 备份中保持原文数据原貌。遇到结构化密钥字段拒绝打包，不静默截断或改写原文。
  const verify=(ok,message)=>{if(!ok)throw Object.assign(new Error(),{backupHint:message})};
  function checkJSON(obj){
    if(!obj||typeof obj!=='object')return;
    for(const k of Object.keys(obj)){
      verify(!/^(?:(?:api|secret|private|access)[_-]?key|api[_-]?profiles?|authorization|credentials?|password|secret|cookie|(?:access|refresh|auth|web|api|session)?[_-]?token)$/i.test(k),'检测到敏感配置字段，已停止备份。');
      checkJSON(obj[k]);
    }
  }
  function localCopy(id){
    const saved=JSON.parse(MemoryStore.getItem(MemoryStore.shellKey)||'{}');
    const keys=MemoryStore.keys(id),values=Object.create(null),fixed=new Map([
      [keys.settings,'name minerModel compactModel chatModel watcher archive miner compression minerMode compactMode gatewayMode profile useTools excludeInjected target windowDays keepToolPairs watermark contextWindowTokens'],
      [keys.injection,'summaryLimit minImportance characterBudget'],
      [keys.dream,'automaticDream nsfwEnabled oneShot excludedTypes multipliers prompts']
    ]);
    const {covers,books}=keys;
    const noteFields={note:'title text revision',sealed:'request',book:'request'};
    for(let i=0;i<MemoryStore.length;i++){
      const k=MemoryStore.key(i);if(!k)continue;
      const read=()=>JSON.parse(MemoryStore.getItem(k));
      if(fixed.has(k))values[k]=pick(read(),fixed.get(k));
      else if(k===keys.imports)values[k]=read().map(v=>pick(v,'id type title text tags topic utc'));
      else if(k===keys.feelings)values[k]=read().map(([uid,v])=>[uid,pick(v,'_base text summaryMode coarseSummary coreTerms retainRange retainAnchor eventAnchor deleted')]);
      else if(k===keys.rules)values[k]=Object.fromEntries(Object.entries(read()).map(([uid,v])=>[uid,pick(v,'text enabled')]));
      else if(k.startsWith(covers)&&!k.slice(covers.length).includes(':'))values[k]=pick(read(),'name archive pattern photo');
      else if(k.startsWith(books)){
        const parts=k.slice(books.length).split(':');if(parts.length===2&&Object.hasOwn(noteFields,parts[0]))values[k]=pick(read(),noteFields[parts[0]]);
      }
    }
    return {memoryId:id,profile:pick(saved.edits?.[id],'avatar label aiName userName userGender scenario'),rebuild:pick(saved.rebuild?.[id],'mode'),values};
  }
  // ZIP32，小端，UTF-8 文件名，逐文件压缩、回读和 CRC32 校验；内存仅保留压缩结果。
  function archive(){
    const utf=new TextEncoder(),chunks=[],central=[],entries=[],now=new Date(),table=new Uint32Array(256);
    let size=0,centralSize=0;
    for(let i=0;i<256;i++){let x=i;for(let b=0;b<8;b++)x=x&1?0xedb88320^(x>>>1):x>>>1;table[i]=x}
    function crc32(bytes){let c=0xffffffff;for(let i=0;i<bytes.length;i++)c=table[(c^bytes[i])&255]^(c>>>8);return (c^0xffffffff)>>>0}
    const zipLimit='超出普通 ZIP 容量限制，未生成文件。';
    const transform=async(bytes,codec)=>new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(codec)).arrayBuffer());
    async function add(path,bytes){
      const name=utf.encode(path),crc=crc32(bytes);
      // deflate 输出 RFC 1950：移除 2 字节 zlib 头与 4 字节 Adler-32，得到 ZIP 使用的裸流。
      const packed=await transform(bytes,new CompressionStream('deflate'));
      const raw=packed.subarray(2,packed.length-4);
      verify(packed.length>=8&&!(packed[1]&32),'当前浏览器的压缩格式不兼容。');
      const restored=await transform(packed,new DecompressionStream('deflate'));
      verify(restored.length===bytes.length&&crc32(restored)===crc,'压缩校验失败，请重试。');
      verify(size+30+name.length+raw.length<0xffffffff&&bytes.length<0xffffffff&&entries.length<65534,zipLimit);
      const h=new DataView(new ArrayBuffer(30)),d=new DataView(new ArrayBuffer(46));
      h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint16(6,0x800,true);h.setUint16(8,8,true);
      h.setUint16(10,(now.getHours()<<11)|(now.getMinutes()<<5)|(now.getSeconds()>>1),true);
      h.setUint16(12,((now.getFullYear()-1980)<<9)|((now.getMonth()+1)<<5)|now.getDate(),true);
      h.setUint32(14,crc,true);h.setUint32(18,raw.length,true);h.setUint32(22,bytes.length,true);h.setUint16(26,name.length,true);
      d.setUint32(0,0x02014b50,true);d.setUint16(4,20,true);new Uint8Array(d.buffer,6,26).set(new Uint8Array(h.buffer,4));d.setUint32(42,size,true);
      chunks.push(h,name,raw);central.push(d,name);size+=30+name.length+raw.length;centralSize+=46+name.length;
      entries.push({path,bytes:bytes.length,crc32:crc.toString(16).padStart(8,'0')});
    }
    async function json(path,value){checkJSON(value);await add(path,utf.encode(JSON.stringify(value)))}
    async function finish(meta){
      await json('manifest.json',{schema:'sm-web-backup-v1',createdAt:now.toISOString(),...meta,files:entries.slice()});
      verify(size+centralSize+22<0xffffffff,zipLimit);
      const end=new DataView(new ArrayBuffer(22));end.setUint32(0,0x06054b50,true);end.setUint16(8,entries.length,true);end.setUint16(10,entries.length,true);end.setUint32(12,centralSize,true);end.setUint32(16,size,true);
      return new Blob([...chunks,...central,end],{type:'application/zip'});
    }
    return {add,json,finish};
  }
  async function exportMemory(target,{live=()=>true,progress=()=>{}}={}){
      const {id}=target;
      verify(typeof CompressionStream==='function'&&typeof DecompressionStream==='function','当前浏览器不支持 ZIP 压缩，请更新浏览器。');
      verify(/^[a-zA-Z0-9_-]+$/.test(id),'记忆体标识异常，已停止备份。');
      const z=archive(),base=`memory-data/${id}/`,local=localCopy(id);
      await z.json('local.json',local);
      const read=async path=>{
        verify(live(),'已取消');
        const bytes=await MemoryAPI.readBackupFile(path);
        return {bytes,value:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))};
      };
      let total=0,days=0,stamp=null;
      if(target.local){
        await z.json('memory.json',pick(target,'id label aiName userName userGender scenario local createdAt updatedAt'));
      }else{
        progress('正在校验记忆体与原始快照…');
        const index=(await read('memories.json')).value;
        const matches=(Array.isArray(index)?index:index.memories).filter(x=>x.id===id),meta=matches[0];
        verify(matches.length===1&&meta.dataUrl===base+'strata-data.json'&&meta.dataUrl===target.dataUrl&&(!meta.memoryId||meta.memoryId===id),'记忆体索引不一致，已停止备份。');
        const {bytes,value:d}=await read(meta.dataUrl);
        verify(d.memoryId===id&&(!d.threadId||d.threadId===id)&&Array.isArray(d.conversations),'快照归属不一致，已停止备份。');
        const counts=meta.counts||{},matchesCount=(v,n)=>v==null||v===n;
        verify(['events','notes','notebooks','features','rules','dreams'].every(k=>Array.isArray(d[k])&&matchesCount(counts[k],d[k].length))&&matchesCount(counts.summaries,d.events.filter(e=>e.kind==='summaries').length)&&matchesCount(counts.conversationDays,d.conversations.length),'快照统计不符，未生成备份。');
        stamp=d.snapshotAt||null;
        // termDays 的键是被提及的词，包括 token；只允许日期到计数的映射。
        const {termDays,...contents}=d;
        verify(Object.values(termDays||{}).every(v=>v&&typeof v==='object'&&Object.entries(v).every(([date,n])=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isSafeInteger(n))),'词频索引异常，未生成备份。');
        checkJSON(contents);
        await z.json('memory.json',pick(meta,'id memoryId label scenario purpose status createdAt updatedAt userName aiName runtime bindings primaryBindingId watcherEnabled watcherModules automaticFullMining automaticMemoryMaintenance automaticCompression automaticDream minerMode rebuild mcpModules health snapshotAt dataUrl counts firstContentDate lastContentDate activity'));
        await z.add('strata-data.json',bytes);
        const dates=new Set();
        for(const day of d.conversations){
          verify(live(),'已取消');
          verify(/^\d{4}-\d{2}-\d{2}$/.test(day.date)&&day.url===`strata-conversations/${day.date}.json`&&!dates.has(day.date),'每日对话索引异常，已停止备份。');
          dates.add(day.date);progress(`正在压缩并校验 · ${days+1} / ${d.conversations.length} 天`);
          const {bytes:source,value:list}=await read(base+day.url);
          verify(Array.isArray(list)&&list.length===day.count&&list.every(x=>x.date===day.date&&(!x.memoryId||x.memoryId===id)&&(!x.threadId||x.threadId===id)),`${day.date} 的对话校验失败，未生成备份。`);
          checkJSON(list);await z.add(day.url,source);total+=list.length;days++;
        }
        verify(matchesCount(counts.conversations??counts.messages,total),'对话总数不符，未生成备份。');
      }
      const blob=await z.finish({memoryId:id,snapshotAt:stamp,localOnly:!!target.local,days,messages:total});
      progress('',{days,total});
      return blob;
  }
  return {exportMemory};
})();

;
// 同一会话只发起一次解锁。迟到的拒绝响应不再要求用户重复登录。
function createSessionWorkflow({port, askToken}) {
  let generation = 0, pending;
  async function unlock() {
    const status = await port.status();
    if (status.bootstrapPending) throw Error('请先在主机领取初始访问令牌');
    if (!status.enabled) throw Error('服务尚未配置访问令牌');
    let message = '';
    for (;;) {
      const token = await askToken(message);
      if (!token) throw Error('已取消登录');
      try {
        await port.unlock(token);
        generation++;
        return;
      } catch (error) {
        if (error.status !== 401) throw error;
        message = '访问令牌无效，请重新输入';
      }
    }
  }
  async function run(operation, {write = false, signal} = {}) {
    signal?.throwIfAborted();
    const started = generation;
    try { return await operation(); } catch (error) {
      if (error.status !== 401) throw error;
      signal?.throwIfAborted();
      if (generation === started) {
        pending ??= unlock().finally(() => { pending = null; });
        await pending;
      }
      if (write) throw Error('登录已恢复，原操作未提交，请核对后重新操作');
      signal?.throwIfAborted();
      return operation();
    }
  }
  return {run};
}

;
// 每次打开表单固定目标。提交后只允许重新读取清单，不按名称猜测新库 ID。
function createLibraryWorkflow(port, target) {
  const id=target?.id, label=target?.label;
  const pending=target?.configured===false && target.layout==='memory-v1';
  let plan;
  async function preview(){
    if(!id)throw Error('未指定目标记忆体');
    plan=null;
    const result=await port.preview(id);
    if(result?.memoryId!==id)throw Error('预览目标不一致，请刷新清单');
    if(result.allowed!==true)return {reason:result.reason||'服务暂不允许删除此记忆体'};
    if(result.label!==label||!result.token||!result.impact||result.recoverable!==true)
      throw Error('名称已变化或服务未确认备份能力，不能删除');
    if(!['messages','feelings','features','notes','bindings','files','moduleDataFiles'].every(key=>Number.isSafeInteger(result.impact[key])&&result.impact[key]>=0))
      throw Error('删除影响清单不完整');
    plan={token:result.token};
    return {impact:result.impact};
  }
  let busy=false, receipt, done;
  async function submit(action, fields={}) {
    if(busy)throw Error('正在处理，请稍候');
    if(done)return done;
    busy=true;
    try {
      if(!receipt){
        const name=fields.label?.trim();
        if(action==='create'&&!target){
          if(!name)throw Error('请输入名称');
        }else if(action==='configure'&&pending&&id){
          if(!name||!fields.ai?.trim()||!fields.user?.trim()||!fields.scenario)throw Error('请填写名称、双方称呼并选择场景');
        }else if(action==='remove'&&id){
          if(!plan)throw Error('请先预览删除影响');
          if(fields.confirmation!==label)throw Error('请输入完整且一致的记忆体名称');
        }else throw Error('操作目标无效');
        if(action==='configure'){
          const fresh=(await port.list()).find(m=>m.id===id);
          if(!fresh||fresh.label!==label||fresh.configured!==false||fresh.layout!==target.layout)throw Error('记忆体状态已变化，请刷新清单再操作');
        }
        try {
          const result=action==='remove'?await port.remove(id,{...plan,confirmation:fields.confirmation}):await port.save(action==='create'?{libraryName:name}:
            {memoryId:id,libraryName:name,ai:fields.ai.trim(),user:fields.user.trim(),scenario:fields.scenario});
          if(!result?.id||(id&&result.id!==id))throw Error('返回的目标不匹配');
          receipt={action,id:result.id};
        }catch(error){
          if(error.unsubmitted)throw error;
          receipt={action,id,unknown:true};
        }
        if(receipt.id)port.invalidate(receipt.id);
      }
      const {action:op,id:key,unknown}=receipt;
      let rows;
      try{rows=await port.list()}catch{
        return {retry:true,message:unknown?'提交结果未知，请只刷新清单核对。':'已提交成功，但清单刷新失败。请只刷新清单。'};
      }
      const row=rows.find(m=>m.id===key);
      const verified=op==='remove'?!row:op==='configure'?row?.configured===true:!!row;
      if(!verified&&!unknown)return {retry:true,message:'已提交，清单尚未同步，请稍后重新核对。'};
      return done={rows,removed:op==='remove'&&verified?key:null,
        message:!verified?'提交结果未确认，请先核对清单，勿重复提交。':
          {create:'已创建，可稍后继续配置',configure:'配置已保存',remove:'记忆体已删除'}[op]};
    }finally{busy=false}
  }
  return {submit,preview};
}

;
// 只接受服务声明的同端口 IPv4 地址，不把任意外部链接或查询串展示给用户。
function createAccessWorkflow(read){
 return async signal=>{
   if(!read)return {state:'unavailable'};
   try{
     const result=await read(signal);
     if(typeof result?.enabled!=='boolean')throw Error();
     if(!result.enabled)return {state:'disabled'};
     if(!result.authenticationEnabled)return {state:'insecure'};
     const {port,urls}=result;
     if(!Number.isInteger(port)||port<1||port>65535||!Array.isArray(urls))throw Error();
     const addresses=urls.filter(url=>{
       const match=typeof url==='string'&&/^http:\/\/(\d{1,3}(?:\.\d{1,3}){3}):(\d+)\/?$/.exec(url);
       return match&&Number(match[2])===port&&match[1].split('.').every(n=>String(+n)===n&&+n<=255)&&! /^(0|127)\./.test(match[1]);
     });
     return {state:addresses.length?'enabled':'empty',port,addresses:[...new Set(addresses)]};
   }catch{return {state:'failed'}}
 };
}

;
// 预览只属于一个库、窗口、动作及批次，变更选择或开始提交立即作废。
function createWindowWorkflow(memoryId,port){
 let data,plan,generation=0,writing=false;
 const cancel=()=>{plan=null;generation++};
 const stale=()=>Error('目标已变化，请刷新后重试。');
 async function list(signal){
   if(writing)throw Error('请等待操作完成。');
   cancel();data=null;const version=generation;
   const result=await port.request(memoryId,'',null,signal);
   if(version!==generation||signal?.aborted||result.memoryId!==memoryId||!Array.isArray(result.bindings))throw stale();
   data=result;return data;
 }
 function actions(item){
   if(!data?.bindings.includes(item)||item.readOnly||port.readOnly)return [];
   const primary=data.primaryBindingId===item.id;
   return [...(!primary&&item.enabled!==false&&item.mode!=='import_only'?['primary']:[]),...(item.mode!=='import_only'?[item.enabled?'disable':'enable']:[]),
     ...(['host','direct','queue'].includes(item.rebuildMode)?['rebuild']:[]),...(item.canImport?['import']:[]),
     ...(!primary?['remove']:[])];
 }
 async function preview(bindingId,action,batchId,signal){
   if(writing)throw stale();cancel();const version=generation;
   const item=data?.bindings.find(b=>b.id===bindingId);
   if(!item||item.readOnly||port.readOnly)throw stale();
   if(action==='revert'?(!batchId||!item.batches?.some(b=>b.id===batchId&&b.status==='applied')):(!actions(item).includes(action)||batchId))throw stale();
   if(action==='rebuild'&&item.rebuildMode==='host')return {rebuildMode:'host'};
   const intent={bindingId,action,...(batchId?{batchId}:{})};
   const next=await port.request(memoryId,'plan',intent,signal);
   if(version!==generation||signal?.aborted||!next.token||next.memoryId!==memoryId||next.bindingId!==bindingId||next.action!==action||batchId&&next.batchId!==batchId)throw stale();
   if(action==='rebuild'&&next.rebuildMode!==item.rebuildMode)throw stale();
   plan={intent,token:next.token,mode:next.rebuildMode};return next;
 }
 async function apply(signal){
   if(!plan||writing||signal?.aborted)throw stale();
   const {intent,token,mode}=plan;cancel();writing=true;data=null;
   try{
     const result=await port.request(memoryId,'apply',{...intent,token},signal);
     if(!result.applied||result.memoryId!==memoryId||result.action!==intent.action||result.bindingId!==intent.bindingId||intent.batchId&&result.batchId!==intent.batchId)throw stale();
     if(intent.action==='rebuild'&&(result.rebuildMode!==mode||!!result.queued!==(mode==='queue')))throw stale();
     return result;
   }catch(e){if(e.rejected)throw e;throw Error('提交结果未确认，请刷新核对，不要重复提交。')}
   finally{writing=false;port.invalidate?.(memoryId)}
 }
 return {list,actions,preview,apply,cancel,readOnly:!!port.readOnly};
}

;
function createAutomationWorkflow(id,port){
 const keys=['archive','miner','compression'];
 let current=null,busy=false;
 const valid=row=>row&&typeof row.memoryId==='string'&&typeof row.running==='boolean'&&typeof row.enabled==='boolean';
 async function read(signal){
   current=null;
   const result=await port.read(id,signal);
   if(!port.snapshot){
     if(id?(!valid(result)||result.memoryId!==id):
       (typeof result?.supervisor?.running!=='boolean'||!Array.isArray(result.workers)||!result.workers.every(valid)))throw Error('状态不完整');
   }
   if(id&&!keys.every(k=>typeof result?.modules?.[k]==='boolean'))throw Error('设置不完整');
   current=result;return result;
 }
 async function run(signal,change){
   if(busy||signal?.aborted)return;
   if(change&&(!id||!current||current.readOnly||port.snapshot||!keys.includes(change.module)||typeof change.enabled!=='boolean'))throw Error('不能修改该设置');
   busy=true;
   try{
     let saved=false,startFailed=false;
     if(change){
       try{
         const reply=await port.write(id,{module:change.module,enabled:change.enabled},signal);
         saved=reply?.applied===true&&reply.memoryId===id;startFailed=!!reply?.startFailed;
       }catch{} // 写入结果可能未知。仅重新读取，不重放。
     }
     if(signal?.aborted)return;
     let data;
     try{data=await read(signal)}catch{throw Error(change?'未能核对提交结果，请刷新查看，勿重复提交。':'无法读取后台状态，请检查连接或登录状态。')}
     let message='';
     if(change){
       if(!saved)message='未确认保存成功，以下为重新读取的设置。';
       else if(data.modules[change.module]!==change.enabled)message='设置已变化，以下为服务返回的最新值。';
       else message=startFailed?'设置已保存，但未能启动后台服务。':'设置已保存。';
     }
     return {data,message,warning:!!change&&(!saved||startFailed||data.modules[change.module]!==change.enabled)};
   }finally{busy=false}
 }
 return {run,snapshot:!!port.snapshot};
}

;
// 浏览器可能在登录或切换页面前就发出安装事件。
const StoneInstall=(()=>{
 let promptEvent,installed=false;
 const change=()=>window.dispatchEvent(new Event('stone-install-change'));
 window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();promptEvent=event;change()});
 window.addEventListener('appinstalled',()=>{installed=true;promptEvent=null;change()});
 function mount(host,signal){
   function render(){
     const standalone=installed||navigator.standalone||matchMedia('(display-mode: standalone)').matches;
     const action=document.createElement('button');action.type='button';action.className='pref-field';
     const text=document.createElement('p');text.className='access-hint';
     host.replaceChildren();
     if(standalone)text.textContent='已在此设备安装。';
     else if(window.top!==window.self){
       const link=document.createElement('a');link.href=new URL('./',document.baseURI).href;link.target='_blank';link.rel='noopener noreferrer';link.className='pref-field';link.textContent='在新标签页打开安装入口';host.append(link);
       text.textContent='请在独立标签页安装，预览框内可能不显示安装选项。';
     }else if(promptEvent){
       action.textContent='安装磐石记忆';host.append(action);
       action.onclick=async()=>{
         const event=promptEvent;if(!event)return;
         promptEvent=null;action.disabled=true;
         try{await event.prompt();await event.userChoice}catch{}finally{change()}
       };
     }else text.textContent='在 Chrome 或 Edge 菜单中选择「安装应用」或「创建快捷方式」。在 iPhone、iPad 上，用 Safari 打开，点「分享」→「添加到主屏幕」。';
     if(text.textContent)host.append(text);
   }
   window.addEventListener('stone-install-change',render,{signal});render();
 }
 return {mount};
})();
// 安装能力只在本机 HTTPS（或 localhost）直接打开时注册；预览代理路径不接管。
if('serviceWorker' in navigator && window.isSecureContext && window.top===window.self){
 const base=new URL('./',document.baseURI);
 if(!base.pathname.startsWith('/preview/')){
  const register=()=>navigator.serviceWorker.register(new URL('sw.js',base),{scope:base.pathname}).catch(()=>{});
  if(document.readyState==='complete')register();else window.addEventListener('load',register,{once:true});
 }
}

;
function requestAccessToken(message) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'shell-dialog access-dialog';
    dialog.setAttribute('aria-labelledby', 'access-title');
    dialog.innerHTML = `<form method="dialog" autocomplete="off">
      <h2 id="access-title">登录磐石记忆</h2>
      <label>Web 访问令牌<input type="password" autocomplete="off" required autofocus></label>
      <p class="shell-note">正式服务 · 此设备登录有效期为 30 天。</p>
      <p role="alert"></p>
      <footer><button type="button">取消</button><button type="submit">登录</button></footer>
    </form>`;
    const input = dialog.querySelector('input');
    dialog.querySelector('[role=alert]').textContent = message;
    dialog.querySelector('button').onclick = () => dialog.close();
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault();
      if (input.value.trim()) dialog.close('submit');
      else input.value = '';
    };
    dialog.onclose = () => {
      const token = dialog.returnValue === 'submit' ? input.value.trim() : null;
      input.value = '';
      dialog.remove();
      resolve(token);
    };
    document.body.append(dialog);
    dialog.showModal();
  });
}

;
// 仅静态托管入口可以注入正式配置；URL 参数和浏览器偏好不参与选择。
if (document.querySelector('meta[name="stone-service"]')) {
  // 交给当前入口解析相对路径；DSH 预览代理会处理同源前缀，不能再拼成完整 3080 URL。
  const serviceUrl = path => path.replace(/^\//, '');
  async function send(path, options = {}) {
    const response = await fetch(serviceUrl(path), {...options, cache:'no-store', credentials:'same-origin', mode:'same-origin', redirect:'error'});
    if (!response.ok) {
      const reason = {403:'无权访问', 404:'记录不存在或服务不支持此操作', 409:'状态已变化，请关闭后重新预览', 422:'请核对输入和目标', 503:'服务暂不可用'}[response.status] || '请求失败';
      const code=(path.startsWith('api/profiles')||path.includes('/windows')||path.includes('/strategy')||path.includes('/trim')||path.includes('/gateway/'))?(await response.json().catch(()=>null))?.code:undefined;
      throw Object.assign(Error(`${reason}（${response.status}）`), {status:response.status,code});
    }
    return response.json();
  }
  const session = createSessionWorkflow({askToken:requestAccessToken, port:{
    status:() => send('/api/auth/status'),
    async unlock(token) {
      const result = await send('/api/auth/unlock', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({token})});
      if (result.unlocked !== true) throw Error('未能确认登录结果');
    }
  }});

  const libraryPath = (id, suffix) => `api/libraries/${encodeURIComponent(id)}/${suffix}`;
  const manifestMeta = new Map();

  const dateFormat = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'});

  function stamp(value) {
    if (!value) return {date:'', time:''};
    const text = String(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return {date:text, time:''};
    const date = new Date(text);
    if (Number.isNaN(date.getTime())) return {date:'', time:''};
    const parts = Object.fromEntries(dateFormat.formatToParts(date).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
    return {date:`${parts.year}-${parts.month}-${parts.day}`, time:`${parts.hour}:${parts.minute}`};
  }

  function parseList(value) {
    try { const list = JSON.parse(value || '[]'); return Array.isArray(list) ? list : []; } catch { return []; }
  }

  function numberText(value) {
    const digits = {'零':0,'〇':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
    if (/^\d+$/.test(value)) return Number(value);
    if (value.includes('十')) {
      const [a, _, b] = value.split(/(十)/);
      return (a ? digits[a] ?? 1 : 1) * 10 + (b ? digits[b] ?? 0 : 0);
    }
    return digits[value.replace(/^零+/, '')] ?? 0;
  }

  // 与快照导出采用相同的时间投影，仅用于摘要没有 event_time 时显示内容中的时刻。
  function clock(text) {
    const match = /(凌晨|深夜|夜里|早上|上午|中午|下午|傍晚|晚上)\s*([零〇一二两三四五六七八九十\d]+)[点时](?:([零〇一二两三四五六七八九十\d]+)分?|(半))?/.exec(String(text || '').slice(0, 85));
    if (!match) return '';
    const [, period, hText, mText, half] = match;
    let hour = numberText(hText), minute = half ? 30 : numberText(mText || '');
    if (['下午', '傍晚', '晚上'].includes(period) && hour < 12) hour += 12;
    if (period === '中午' && hour >= 1 && hour <= 3) hour += 12;
    if (['深夜', '夜里'].includes(period) && hour >= 7 && hour < 12) hour += 12;
    if (['凌晨', '深夜', '夜里'].includes(period) && hour === 12) hour = 0;
    return hour >= 0 && hour < 24 && minute >= 0 && minute < 60 ? `${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')}` : '';
  }

  async function mapLimit(items, limit, worker) {
    const result = new Array(items.length);
    let index = 0;
    async function run() {
      while (index < items.length) {
        const current = index++;
        result[current] = await worker(items[current], current);
      }
    }
    await Promise.all(Array.from({length:Math.min(limit, items.length)}, run));
    return result;
  }

  function mapRule(row) {
    return {id:row.name, title:row.name, text:row.content, enabled:row.injected === true};
  }

  function mapFeeling(row) {
    const eventTime = row.event_time ? stamp(row.event_time) : null;
    const time = eventTime?.time || clock(row.content);
    return {
      id:row.id, revision:row.revision, manualProtected:row.source==='manual', kind:'summaries', date:row.source_date || eventTime?.date || '', time,
      importance:row.importance, eventAnchor:false, retainAnchor:false, retainRange:row.retainRange, retainIds:row.retainIds, anchorRevision:row.anchorRevision,
      eventTime:row.event_time || null, summaryMode:row.summary_mode,
      coarseSummary:row.coarse_summary || '', coreTerms:parseList(row.coarse_terms), title:'',
      text:row.content || '', timeBasis:time ? '摘要内容时间' : '仅有摘要日期',
    };
  }

  function mapMessage(row, names) {
    const {date:clockDate, time} = stamp(row.timestamp);
    const date = row.source_date || clockDate;
    return {
      id:row.message_id, seq:row.message_seq, kind:'conversations', date, time, timestamp:row.timestamp, role:row.role,
      title:names[row.role] || '其他', text:row.text || '', timeBasis:'对话记录时间',
    };
  }

  async function reader(id,params,signal){
    const query=new URLSearchParams();
    for(const [key,value] of Object.entries(params))if(value!=null&&value!==false&&value!=='')query.set(key,value===true?'1':String(value));
    const result=await send(libraryPath(id,'reader?'+query),{signal});
    if(result?.memoryId!==id)throw Error('记忆体不匹配');
    if(params.kind==='calendar'||params.kind==='summarySelection')return result;
    if(params.kind==='featureIndex'){
      if(!Array.isArray(result.rows))throw Error('特征索引格式异常');
      return {...result,rows:result.rows.map(row=>({id:row.id,date:row.source_date||'',category:row.category==='habbit'?'habit':row.category,text:row.content||'',importance:row.importance,kind:'features'}))};
    }
    if(!Array.isArray(result.rows)||result.rows.length>20||!Number.isInteger(result.page)||result.page<1||!Number.isInteger(result.total)||result.total<0||!Number.isInteger(result.totalPages))throw Error('分页格式异常');
    const meta=manifestMeta.get(id)||{};
    const names={user:meta.userName||'用户',assistant:meta.aiName||'助手',system:'系统',tool:'工具'};
    const rows=result.rows.map(row=>{
      if(params.date&&row.source_date!==params.date)throw Error('记录日期不匹配');
      if(params.kind==='conversations'||params.kind==='retained')return mapMessage(row,names);
      if(params.kind==='summaries')return {...mapFeeling(row),eventAnchor:!!row.eventAnchor,retainAnchor:!!row.retainAnchor};
      return {id:row.id,date:row.source_date||'',category:row.category==='habbit'?'habit':row.category,text:row.content||'',importance:row.importance,kind:'features'};
    });
    return {...result,rows};
  }

  async function loadNotebooks(id, signal) {
    const status = await send(libraryPath(id, 'notebooks'), {signal});
    if (!Array.isArray(status?.topics)) throw Error('笔记本书架格式异常');
    const notebooks = status.topics.map(topic => ({
      id:topic.id, name:topic.visibility === 'visible' ? topic.name : '已封存笔记本',
      kind:topic.kind, visibility:topic.visibility === 'visible' ? 'visible' : 'sealed',
      isArchived:!!topic.isArchived, isDefault:!!topic.isDefault,
      createdAt:topic.createdAt, updatedAt:topic.updatedAt, count:Number(topic.entryCount) || 0,
      coverPath:topic.coverPath,
    }));
    const topics = status.topics.filter(topic => topic.kind === 'standard');
    const groups = await mapLimit(topics, 4, async topic => {
      const entries = await send(libraryPath(id, `notebooks/topics/${encodeURIComponent(topic.id)}/entries`), {signal});
      if (!Array.isArray(entries)) throw Error('笔记目录格式异常');
      const rows = await mapLimit(entries, 6, async entry => {
        const note = await send(libraryPath(id, `notebooks/entries/${encodeURIComponent(entry.id)}`), {signal});
        const sealed = topic.visibility !== 'visible' || entry.visibility !== 'visible' || note.visibility !== 'visible';
        const createdAt = note.createdAt || entry.createdAt;
        const when = stamp(createdAt);
        const tags = Array.isArray(note.tags) ? note.tags : Array.isArray(entry.tags) ? entry.tags : [];
        return {
          tags:sealed ? [] : tags, id:entry.id, kind:'notes', date:when.date, time:when.time,
          title:sealed ? '已封存笔记' : (note.title || entry.title || '未命名笔记'),
          text:sealed ? '' : (note.body ?? ''), topicId:topic.id,
          topicName:topic.visibility === 'visible' ? topic.name : '已封存笔记本', topicKind:'standard',
          visibility:sealed ? 'sealed' : 'visible', revision:note.revision ?? entry.revision,
          createdAt, updatedAt:note.updatedAt || entry.updatedAt, timeBasis:'笔记写入时间',
        };
      });
      return rows.filter(Boolean);
    });
    const notes = groups.flat().sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.id).localeCompare(String(b.id)));
    return {notebooks, notes};
  }

  async function loadDreams(id, signal) {
    const result = await send(libraryPath(id, 'dreams'), {signal});
    const entries = Array.isArray(result?.entries) ? result.entries : [];
    const rows = await mapLimit(entries, 4, async entry => {
      const detail = await send(libraryPath(id, `dreams?date=${encodeURIComponent(entry.date)}`), {signal});
      const dream = detail?.latest;
      if (!dream?.body) return null;
      return {id:dream.date || entry.date, kind:'dreams', date:dream.date || entry.date, time:'', title:dream.title || entry.title || '梦', text:dream.body, dreamType:dream.dreamType || entry.dreamType};
    });
    return rows.filter(Boolean);
  }

  async function loadMemoryData(id,signal){
    const meta=manifestMeta.get(id)||{};
    const {days,facetCounts,anchorCounts,timezone}=await reader(id,{kind:'calendar'},signal);
    if(!Array.isArray(days)||days.some(d=>!/^\d{4}-\d{2}-\d{2}$/.test(d.date)))throw Error('日期索引异常');
    days.sort((a,b)=>b.date.localeCompare(a.date));
    const counts=Object.fromEntries(['conversations','summaries','features'].map(k=>[k,days.reduce((sum,d)=>sum+d[k],0)]));
    if(facetCounts&&typeof facetCounts==='object')counts.features=Object.values(facetCounts).reduce((sum,n)=>sum+(Number(n)||0),0);
    counts.anchors=anchorCounts?.total||0;
    return {threadId:id,memoryId:id,...meta,timezone,days,facetCounts,anchorCounts,counts,
      events:[],features:[],termDays:{},conversations:days.filter(d=>d.conversations).map(d=>({date:d.date,count:d.conversations}))};
  }

  async function latestActivity(id, signal) {
    const [overview, calendar] = await Promise.all([
      send(libraryPath(id, 'overview'), {signal}),
      send(libraryPath(id, 'conversations?calendarPage=1'), {signal}),
    ]);
    const summaryDate = (overview?.recent || []).reduce((latest, row) => row.sourceDate && row.sourceDate > latest ? row.sourceDate : latest, '');
    const days = Array.isArray(calendar?.calendar?.days) ? calendar.calendar.days : [];
    const latestDay = days.filter(day => Number(day.count) > 0).sort((a, b) => b.date.localeCompare(a.date))[0];
    let chatTime = '';
    if (latestDay) {
      const query = `conversations?date=${encodeURIComponent(latestDay.date)}`;
      const first = await send(libraryPath(id, `${query}&page=1`), {signal});
      const totalPages = Math.max(1, Number(first?.rows?.totalPages) || 1);
      const last = totalPages > 1 ? await send(libraryPath(id, `${query}&page=${totalPages}`), {signal}) : first;
      const rows = last?.rows?.rows || [];
      if (rows.length) chatTime = stamp(rows.at(-1).timestamp).time;
    }
    return {summaryDate, chatDate:latestDay?.date || '', chatTime};
  }

  async function writeLibrary(path,method,body){
    let denied=false;
    try {
      return await session.run(async()=>{
        try{return await send(path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})}
        catch(error){denied=[401,403,405,409,422].includes(error.status);throw error}
      },{write:true});
    }catch(error){if(denied)error.unsubmitted=true;throw error}
  }
  function writeProfile(id,input){
    return session.run(async()=>{
      try{
        return await send(libraryPath(id,'settings'),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
      }catch(error){
        if([400,401,403,405,409,422].includes(error.status))error.unsubmitted=true;
        throw error;
      }
    },{write:true});
  }
  const scopedRequest=(id,path,options={})=>session.run(()=>send(libraryPath(id,path),options),{
    signal:options.signal,write:!['HEAD','GET'].includes(options.method||'GET')
  });
  const routes = {
    dream:scopedRequest,
    notebook:scopedRequest,
    importFile:scopedRequest,
    notebookAsset:(id,topicId,filename)=>serviceUrl(libraryPath(id,`notebooks/assets/${encodeURIComponent(topicId)}/${encodeURIComponent(filename)}`)),
    automationRead:(id,signal)=>session.run(()=>send(id?libraryPath(id,'automation'):'api/automation',{signal}),{signal}),
    automationWrite:(id,change,signal)=>session.run(()=>send(libraryPath(id,'automation'),{
      signal,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(change)
    }),{signal,write:true}),
    async windowRequest(id,phase,input,signal){
      const url=libraryPath(id,'windows')+(phase?'/'+phase:'');
      const options=phase?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),signal}:{signal};
      try{return await session.run(()=>send(url,options),{signal,write:phase==='apply'})}
      catch(error){
        const messages={WINDOW_CAPACITY:'监听已满，请先停用其他窗口。',WINDOW_INPUT:'请检查目标和操作。',WINDOW_NOT_FOUND:'窗口或记忆体不存在。',WINDOW_READ_ONLY:'此窗口仅供查看。',WINDOW_PRIMARY:'请先将另一个窗口设为主窗口。',WINDOW_DISABLED:'请先开启监听。',WINDOW_UNSUPPORTED:'当前窗口不支持此操作。',WINDOW_WATCHER:'请先停止该库的监听进程，再进行重建。',WINDOW_SOURCE:'未能读取窗口来源，请检查窗口是否仍可用。',WINDOW_STALE:'窗口或数据已变化，请刷新后重新预览。',WINDOW_DUPLICATE:'这批历史已导入。',WINDOW_BATCH:'导入批次不属于该窗口或已撤回。',WINDOW_MINED:'这批历史已生成摘要，不能直接撤回。',WINDOW_BUSY:'当前记忆体正忙，请稍后刷新。'};
        throw Object.assign(Error(Object.hasOwn(messages,error.code)?messages[error.code]:'未能读取窗口信息，请检查连接和登录状态。'),{rejected:[401,403,405,409,422].includes(error.status)});
      }
    },
    profileRequest(action,body){
      const path='api/profiles'+(action?'/'+action:'');
      const options=action?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{};
      return session.run(()=>send(path,options),{write:!!action});
    },
    readAccess:signal=>session.run(()=>send('api/web-access',{signal}),{signal}),
    readProfile:(id,{signal}={})=>session.run(()=>send(libraryPath(id,'settings'),{signal}),{signal}),
    saveProfile:(id,input)=>writeProfile(id,input),
    async saveLibrary(input){
      const {library}=await writeLibrary('api/libraries','POST',input);
      if(library?.configured!==!!input.memoryId)throw Error('建库阶段未确认');
      return {id:library.memoryId};
    },
    previewLibrary:id=>session.run(()=>send(`api/memories/${encodeURIComponent(id)}/delete-preview`)),
    async removeLibrary(id,input){
      const result=await writeLibrary(`api/memories/${encodeURIComponent(id)}`,'DELETE',input);
      if(result.applied!==true)throw Error('删除结果未确认');
      return {id:result.memoryId};
    },
    async readManifest({signal} = {}) {
      const {libraries} = await session.run(() => send('/api/libraries', {signal}), {signal});
      if (!Array.isArray(libraries) || libraries.some(row => !row?.memoryId || typeof row.libraryName !== 'string')) throw Error('记忆体清单格式异常');
      manifestMeta.clear();
      const memories = libraries.map(row => {
        const meta = {label:row.libraryName, userName:row.user || '用户', aiName:row.ai || '助手'};
        manifestMeta.set(row.memoryId, meta);
        return {id:row.memoryId, configured:row.configured, layout:row.layout, bound:row.bound, bindingCount:row.bindingCount,
          label:row.libraryName, aiName:row.ai, userName:row.user, userGender:row.userGender, scenario:row.scenario, createdAt:row.createdAt,
          counts:{...row.counts, summaries:row.counts?.feelings}};
      });
      return {memories};
    },
    getMemoryData:(id,{signal}={})=>session.run(()=>loadMemoryData(id,signal),{signal}),
    gatewayConsole(id,op,input,signal){
      if(!['status','create','toggle','rotate','retry'].includes(op))throw Error('未知网关操作');
      const url=`api/developer-adapters/openai-memory-gateway/commands/${op}?memory=${encodeURIComponent(id)}`;
      const write=op!=='status';
      return session.run(async()=>{
        const value=await send(url,write?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)}:{signal});
        if(value?.memoryId!==id)throw Error('网关响应不属于当前记忆体');
        return value;
      },{signal,write});
    },
    delivery(id,op,input,signal){
      if(!['pack','status','preview','apply'].includes(op))throw Error('未知操作');
      const url=`api/memories/${encodeURIComponent(id)}/gateway/${op}`;
      if(op==='apply')return writeLibrary(url,'POST',input);
      const options=op==='status'?{signal}:{signal,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)};
      return session.run(()=>send(url,options),{signal});
    },
    trim(id,input,signal){
      const url=libraryPath(id,'trim');
      if(input.action){const {confirmed,...body}=input;return writeLibrary(url,'POST',confirmed?{...body,confirm:true}:body)}
      return session.run(()=>send(url+'?'+new URLSearchParams(input),{signal}),{signal});
    },
    strategy(id,input,bindingId,signal){
      const url=libraryPath(id,'strategy');
      return input?writeLibrary(url,'POST',input):session.run(()=>send(url+(bindingId?'?bindingId='+encodeURIComponent(bindingId):''),{signal}),{signal});
    },
    schedule(id,input,signal){
      const url=libraryPath(id,'schedule');
      return input?writeLibrary(url,'POST',input):session.run(()=>send(url,{signal}),{signal});
    },
    generate(id,operation,input,signal){
      const url=libraryPath(id,'mining/'+operation);
      if(['status','targeted-jobs','targeted-messages'].includes(operation)){
        const query=new URLSearchParams(input);
        return session.run(()=>send(url+'?'+query,{signal}),{signal});
      }
      if(!['flash-check','start','stop','targeted'].includes(operation))throw Error('未知任务');
      return writeLibrary(url,'POST',input);
    },
    template(id,task,input,signal){
      if(!['feelings','features'].includes(task))throw Error('未知任务');
      const url=libraryPath(id,'mining/templates/'+task);
      if(!input)return session.run(()=>send(url,{signal}),{signal});
      return session.run(()=>send(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),signal}),{signal,write:true});
    },
    pin:(id,input)=>writeLibrary(libraryPath(id,'feelings/pin'),'POST',input),
    revise:(id,items)=>writeLibrary(libraryPath(id,'feelings/revise'),'POST',{items}),
    readPage:(id,params,{signal}={})=>session.run(()=>reader(id,params,signal),{signal}),
    readSection:(id,section,{signal}={})=>session.run(async()=>{
      if(section==='notes')return loadNotebooks(id,signal);
      if(section==='dreams')return {dreams:await loadDreams(id,signal)};
      if(section==='rules')return {rules:(await send(libraryPath(id,'rules'),{signal})).rows.map(mapRule)};
      if(section==='overview'){
        const [books,dreams,rules]=await Promise.all(['notebooks','dreams','rules'].map(path=>send(libraryPath(id,path),{signal})));
        return {notebooks:books.topics.map(t=>({...t,count:t.entryCount,name:t.visibility==='visible'?t.name:'已封存笔记本'})),dreams:dreams.entries||[],rules:rules.rows.map(mapRule)};
      }
      throw Error('未知阅读分区');
    },{signal}),
    async getDay(id,date,{signal}={}){
      // 仅供需要完整单日原文的既有校验流程；阅读器直接读单页。
      const rows=[];
      for(let page=1;;page++){
        const result=await routes.readPage(id,{kind:'conversations',date,page},{signal});
        if(result.page!==page)throw Error('对话已变化');
        rows.push(...result.rows);if(page>=result.totalPages)return rows;
      }
    },
    async getLatestActivity(id, options = {}) {
      return session.run(() => latestActivity(id, options.signal), {signal:options.signal});
    },

    rules: id => libraryPath(id,'rules'),
  };

  window.MemoryHTTPRoutes = routes;
}

;
// 页面传记忆体描述符；只有快照适配器解释 dataUrl 和每日相对路径。
const MemoryAPI = (() => {
  async function request(path, options = {}) {
    const response = await fetch(path, {cache: 'no-store', ...options});
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${path}`);
    return response;
  }
  const json = async (path, options) => (await request(path, options)).json();
  const empty = ({label} = {}) => ({label: label || '', events: [], features: [], rules: [],
    notebooks: [], notes: [], dreams: [], conversations: []});

  // 预览代理会重写相对请求，不能把它拼成站点根路径。
  function relativePath(url) {
    const base = new URL('.', document.baseURI);
    if (url.origin !== base.origin) throw new Error('快照地址必须同源');
    const from = base.pathname.split('/').filter(Boolean);
    const to = url.pathname.split('/').filter(Boolean);
    let i = 0;
    while (i < from.length && from[i] === to[i]) i++;
    return (i === from.length ? './' : '../'.repeat(from.length - i)) + to.slice(i).join('/') + url.search;
  }

  function snapshotAdapter({maxAge = 60000} = {}) {
    const cache = new Map();
    const invalidate = id => id == null ? cache.clear() : cache.delete(id);
    async function listMemories(options) {
      const result = await json('memories.json', options);
      invalidate();
      return result;
    }
    async function snapshot(memory, {signal} = {}) {
      signal?.throwIfAborted();
      if (!memory?.dataUrl) return empty(memory);
      const {id, dataUrl, snapshotAt} = memory;
      const current = cache.get(id);
      if (current?.path === dataUrl && current.version === snapshotAt && current.until > Date.now()) {
        if (current.value) return current.value;
        // 带取消信号的消费者不能互相中止。
        if (!signal && !current.signal) return current.pending;
      }
      const entry = {path: dataUrl, version: snapshotAt, signal, until: Date.now() + maxAge};
      cache.set(id, entry);
      try {
        entry.pending = json(relativePath(new URL(dataUrl, document.baseURI)), {signal});
        entry.value = await entry.pending;
        return entry.value;
      } catch (error) {
        if (cache.get(id) === entry) invalidate(id);
        throw error;
      }
    }
    async function getDay(memory, date, {signal} = {}) {
      const data = await snapshot(memory, {signal});
      const day = data.conversations.find(row => row.date === date);
      if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('每日对话索引异常');
      const base = new URL(memory.dataUrl, document.baseURI);
      const url = new URL(day.url || `strata-conversations/${date}.json`, base);
      const rows = await json(relativePath(url), {signal});
      if (!Array.isArray(rows)) throw new Error('每日对话格式异常');
      return rows;
    }
    async function getLatestActivity(memory, options) {
      const data = await snapshot(memory, options);
      const summaryDate = data.events.reduce((d, e) => e.kind === 'summaries' && e.date > d ? e.date : d, '');
      const chatDate = data.conversations.reduce((d, e) => e.date > d ? e.date : d, '');
      let chatTime = '';
      if (chatDate) {
        try {
          const rows = await getDay(memory, chatDate, options);
          chatTime = rows.reduce((a, b) => !a || a.timestamp < b.timestamp ? b : a, null)?.time || '';
        } catch (error) {
          if (error.name === 'AbortError') throw error;
          // 时间不可用时保留索引中的日期。
        }
      }
      return {summaryDate, chatDate, chatTime};
    }
    return {
      listMemories, invalidate, getDay, getLatestActivity,
      // 编辑、归一化与本机补丁不能污染其他消费者的原始快照。
      getMemoryData: async (...args) => structuredClone(await snapshot(...args)),
      exportMemory: (...args) => SnapshotBackup.exportMemory(...args),
      async readBackupFile(path) {
        return new Uint8Array(await (await request(path, {redirect: 'error'})).arrayBuffer());
      },
    };
  }

  // 正式路由由接入方提供，不猜测 CLI 写入接口。导出端点直接返回 ZIP。
  function httpAdapter(routes) {
    const endpoint = (key, ...args) => {
      if (typeof routes[key] !== 'function') throw Error('该功能尚未接入正式服务');
      return routes[key](...args);
    };
    // 旧接入方提供 URL；正式适配器可以直接完成请求并返回结构化结果。
    async function read(key, options, ...args) {
      const value = endpoint(key, ...args);
      return typeof value === 'string' ? json(value, options) : value;
    }
    return {
      listMemories: routes.readManifest || (options => json(routes.listMemories(), options)),
      getMemoryData: async (m, options) => m.local ? empty(m) : read('getMemoryData', options, m.id, options),
      pin:routes.pin&&((m,input)=>routes.pin(m.id,input)),
      revise:routes.revise&&((m,items)=>routes.revise(m.id,items)),
      readPage:(m,params,options)=>read('readPage',options,m.id,params,options),
      readSection:(m,key,options)=>read('readSection',options,m.id,key,options),
      getDay: async (m, date, options) => read('getDay', options, m.id, date, options),
      getLatestActivity: async (m, options) => m.local ? {} : read('getLatestActivity', options, m.id, options),
      async exportMemory(m, {signal} = {}) {
        return (await request(endpoint('exportMemory',m.id), {signal})).blob();
      },
      invalidate(id) { routes.invalidate?.(id); },
    };
  }
  return window.MemoryHTTPRoutes ? httpAdapter(window.MemoryHTTPRoutes) : snapshotAdapter();
})();

;
// 端口：只有明确支持集合条件写的服务才交给正式流程。旧服务只读。
function createRuleHTTP(route, send = fetch) {
  function endpoint(id) {
    if (!id || id === '.' || id === '..') throw Error('无效的目标库');
    const target=route(id);
    const url = new URL(target, document.baseURI);
    if (url.origin !== location.origin || url.search || url.hash) throw Error('无效的规则地址');
    // 保留站点根路径交给同源 fetch；DSH 预览代理会负责前缀重写，绝对 URL 会被再包一层。
    return target.replace(/\/$/, '');
  }
  const options = {redirect:'error', cache:'no-store', credentials:'same-origin'};
  return {
    async list(id) {
      const res = await send(endpoint(id), options);
      if (!res.ok) throw Error('读取规则失败');
      const {rows,version:bodyVersion} = await res.json();
      if (!Array.isArray(rows) || rows.some(r => !r || typeof r.name !== 'string' ||
          typeof r.content !== 'string' || typeof r.injected !== 'boolean') ||
          new Set(rows.map(r=>r.name)).size !== rows.length) throw Error('规则格式异常');
      // 预览代理会过滤 ETag 等响应头；正文版本同样可作为条件写依据。
      const tag = res.headers.get('etag');
      const headerVersion = res.headers.get('X-Rule-Preconditions') === 'collection-v1' ? tag : null;
      const version = [headerVersion, bodyVersion].find(v => /^"[^"\r\n]+"$/.test(v || '')) || null;
      return {version, rows:rows.map(r => ({id:r.name,title:r.name,text:r.content,enabled:r.injected}))};
    },
    async write(id, {action,name,content,version}) {
      if (!/^[\w.()\-\u4e00-\u9fff]+\.md$/.test(name)) return 'rejected';
      const path = endpoint(id), target = path + '/' + encodeURIComponent(name);
      const headers = {'If-Match':version};
      let url = path, method = 'POST', body;
      if (action === 'import' || action === 'update') {
        if (action === 'update') method = 'PUT';
        headers['Content-Type']='application/json';
        body=JSON.stringify({name,content});
      } else if (action === 'delete') { method = 'DELETE'; url = target; }
      else if (['enable','disable'].includes(action)) url = target + '/' + action;
      else return 'rejected';
      const res = await send(url, {...options,method,headers,body});
      if ([409,412].includes(res.status)) return 'conflict';
      if ([401,403,422].includes(res.status)) return 'rejected';
      if (res.status !== 200) return 'unknown';
      return (await res.json()).success === true ? 'saved' : 'unknown';
    }
  };
}

;
// 本机规则差量。底稿已包含旧偏好，版本只在内存比较，不写入存储。
function createSnapshotRulePort({readBase, store, keyFor}) {
  const nonempty = s => typeof s === 'string' && !!s.trim();
  const filename = s => nonempty(s) && /^[\w.()\-\u4e00-\u9fff]+\.md$/.test(s);
  const stem = s => s.trim().replace(/\.md$/i, '').trim().toLowerCase();
  const check = ok => { if (!ok) throw Error('规则数据异常'); };

  function load(id, base) {
    const key = keyFor(id);
    check(nonempty(key) && Array.isArray(base));
    const rows = new Map();
    for (const r of base) {
      check(nonempty(r?.id) && !rows.has(r.id) && typeof r.title === 'string' &&
        typeof r.text === 'string' && typeof r.enabled === 'boolean' &&
        (r.redacted === undefined || typeof r.redacted === 'boolean'));
      rows.set(r.id, {...r});
    }
    const raw = store.getItem(key);
    const data = raw == null ? {rev:0, changes:[]} : JSON.parse(raw);
    check(Number.isSafeInteger(data?.rev) && data.rev >= 0 && Array.isArray(data.changes) &&
      Object.keys(data).length === 2);
    const changes = new Map();
    for (const patch of data.changes) {
      const name = patch?.id, row = rows.get(name);
      check(nonempty(name) && !changes.has(name));
      changes.set(name, patch);
      if (patch.deleted === true) {
        check(Object.keys(patch).length === 2 && !row?.redacted);
        rows.delete(name);
      } else {
        check(Object.keys(patch).length > 1 && Object.keys(patch).every(k => ['id','text','enabled','added'].includes(k)));
        check(patch.enabled === undefined || typeof patch.enabled === 'boolean');
        check(patch.text === undefined || (nonempty(patch.text) && !row?.redacted));
        if (patch.added !== undefined) {
          check(patch.added === true && filename(name) && nonempty(patch.text) && typeof patch.enabled === 'boolean');
          rows.set(name, {id:name, title:name, text:patch.text, enabled:patch.enabled});
        } else if (row) Object.assign(row, patch);
      }
    }
    return {key, rows, changes, rev:data.rev, version:JSON.stringify([id, base, raw])};
  }

  async function list(id) {
    check(nonempty(id));
    const {version, rows} = load(id, await readBase(id));
    return {version, rows:[...rows.values()]};
  }

  async function write(id, {action, name, content, version}) {
    if (!nonempty(id) || !nonempty(name) || !nonempty(version)) return 'rejected';
    try {
      const base = await readBase(id);
      // 从重读差量到写入之间不让出执行权，避免同一页面多个实例互相覆盖。
      const state = load(id, base);
      if (version !== state.version) return 'conflict';
      const {key, rows, changes, rev} = state;
      const row = rows.get(name), original = base.find(r => r.id === name);
      const patch = changes.get(name) || {id:name};
      if (action === 'import') {
        if (!filename(name) || !nonempty(content)) return 'rejected';
        for (const r of rows.values()) {
          if (stem(r.title) === stem(name) || stem(r.id) === stem(name)) return 'rejected';
        }
        changes.set(name, {id:name, added:true, text:content, enabled:true});
      } else if (!row) return 'rejected';
      else if (action === 'delete') {
        if (row.redacted) return 'rejected';
        if (original) changes.set(name, {id:name, deleted:true});
        else changes.delete(name);
      } else {
        if (action === 'update' && !row.redacted && nonempty(content)) patch.text = content;
        else if (action === 'enable' || action === 'disable') patch.enabled = action === 'enable';
        else return 'rejected';
        if (!patch.added) {
          if (patch.text === original.text) delete patch.text;
          if (patch.enabled === original.enabled) delete patch.enabled;
        }
        if (Object.keys(patch).length === 1) changes.delete(name);
        else changes.set(name, patch);
      }
      check(Number.isSafeInteger(rev + 1));
      const next = JSON.stringify({rev:rev + 1, changes:[...changes.values()]});
      store.setItem(key, next);
      return store.getItem(key) === next ? 'saved' : 'rejected';
    } catch { return 'rejected'; }
  }
  return {list, write};
}

;
// 纯应用流程。一个实例只处理一个记忆体，不依赖页面或传输协议。
function createRuleWorkflow(memoryId, port, invalidate = () => {}) {
  if (!memoryId) throw Error('缺少记忆体');
  let snapshot, busy = false, revision = 0, pending = false;
  const result = (phase, message = '') => ({phase, message, rows:snapshot?.rows || [],
    writable:!!snapshot?.version && !pending, revision});
  async function read() {
    const next = await port.list(memoryId);
    // 预览也会读取集合；只有版本改变或核对写入后才作废当前编辑意图。
    if (!snapshot || pending || next.version !== snapshot.version) revision++;
    snapshot = next;
    pending = false;
    return result('ready', snapshot.version ? '' : '服务端尚未支持版本保护，仅可查看。');
  }
  async function refresh() {
    if (busy) return result('busy');
    busy = true;
    try { return await read(); }
    catch { return result('readFailed', '无法读取规则，请重新读取。'); }
    finally { busy = false; }
  }
  async function submit(intent) {
    if (busy) return result('busy');
    const {action, name, content, confirmed} = intent;
    if (action === 'delete' && !confirmed) return result('cancelled');
    if (pending || !snapshot?.version || intent.revision !== revision)
      return result('blocked', '请先重新读取并核对规则。');
    if (!['import','update','enable','disable','delete'].includes(action) ||
        typeof name !== 'string' || !name || (action==='import' && !/^[\w.()\-\u4e00-\u9fff]+\.md$/.test(name)))
      return result('rejected', '请使用有效的 Markdown 文件名。');
    if (['import','update'].includes(action) && !content?.trim())
      return result('rejected', '请填写指令内容。');
    const exists = snapshot.rows.some(r => r.id === name);
    if (action === 'import' ? exists : !exists)
      return result('rejected', exists ? '名称已存在，请换个名字。' : '规则已不存在。');
    busy = true;
    try {
      const outcome = await port.write(memoryId, {action, name, content, version:snapshot.version});
      if (outcome === 'rejected') return result('rejected', '未保存，请检查内容与权限。');
      pending = true;
      invalidate(memoryId);
      if (outcome === 'conflict') return result('conflict', '规则已有变化，请先核对新版本。');
      if (outcome !== 'saved') return result('unknown', '写入结果未知，请重新读取核对。');
      try { return await read(); }
      catch { return result('stale', '已保存，刷新失败。请重新读取，不要重复提交。'); }
    } catch {
      pending = true;
      invalidate(memoryId);
      return result('unknown', '写入结果未知，请重新读取核对。');
    } finally { busy = false; }
  }
  return {refresh, submit};
}

;
// 每次挂载绑定一个记忆体。只保留当天正文，命中仅保留摘录和定位信息。
function createArchiveWorkflow({memory, dates, getDay, readPage, label, publish, size=20}) {
  if (!memory?.id) throw Error('缺少记忆体');
  const days=[...new Set(dates)].sort().reverse();
  const state={mode:'day',active:'',dayRows:[],dayPage:1,focus:-1};
  let job, retryPage, closed=false, target, queue=[], failed=[];
  function reset(){
    queue=[];failed=[];
    Object.assign(state,{keyword:'',hits:[],resultPage:1,resultTotal:0,resultPages:0,done:0,total:0,scanning:false});
  }
  reset();
  function cancel(){job?.abort();job=null;state.scanning=false;}
  function begin(){cancel();job=new AbortController();return job.signal;}
  function emit(phase,scroll=false){
    if(!closed)publish({...state,phase,scroll,remaining:queue.length,failures:failed.length});
  }
  async function read(key,signal){
    const rows=await getDay(memory,key,{signal});
    if(!Array.isArray(rows)||rows.some(r=>typeof r?.text!=='string'||(r.date&&r.date!==key)))throw Error('对话格式异常');
    return rows.map(row=>({...row,kind:'conversations',id:row.id===''?null:row.id}));
  }
  // 老快照无消息编号时，校验原位置、时间、角色和完整正文；不按相近时间猜测。
  function fingerprint(row){
    const value=JSON.stringify([row.time,row.role,row.speaker,row.text]);
    let hash=2166136261;
    for(let i=0;i<value.length;i++)hash=Math.imul(hash^value.charCodeAt(i),16777619);
    return hash;
  }
  function locate(rows,hit){
    if(hit.id!=null){
      const index=rows.findIndex(r=>r.id===hit.id);
      return index>=0&&!rows.some((r,i)=>i!==index&&r.id===hit.id)?index:-1;
    }
    const row=rows[hit.index];
    return row&&row.id==null&&fingerprint(row)===hit.check?hit.index:-1;
  }
  // 正式模式只缓存当前结果页的摘录，打开上下文不覆盖结果页元数据。
  async function loadPage(page,at=null,scroll=false){
    if(closed)return;
    const signal=begin(),results=state.mode==='results';
    const query={kind:'conversations',page};
    if(!results||state.scope!=='all')query.date=state.active;
    if(results){
      query.search=state.keyword;
      if(state.scope==='evidence')query.role='user';
    }else if(at?.hit?.id!=null&&at.hit.id!=='')query.focusId=at.hit.id;
    retryPage=()=>loadPage(page,at,scroll);
    state.dayRows=[];state.focus=-1;
    emit('loading',scroll);
    try{
      const response=await readPage(memory,query,{signal});
      if(signal.aborted)return;
      const {rows,page:current,pageSize,total,totalPages,focusMissing}=response;
      if(!Number.isInteger(current)||current<1||!Number.isInteger(pageSize)||pageSize<1||
        !Number.isInteger(total)||total<0||!Number.isInteger(totalPages)||totalPages<0||
        !Array.isArray(rows)||rows.length>pageSize||rows.some(r=>typeof r?.text!=='string'||
          !/^\d{4}-\d{2}-\d{2}$/.test(r.date)||query.date&&r.date!==query.date||query.role&&r.role!==query.role))throw Error('对话页格式异常');
      if(results){
        const re=pattern();
        Object.assign(state,{hits:rows.map(row=>excerpt(row,row.date,re)),resultPage:current,resultTotal:total,resultPages:totalPages});
        emit('results',scroll);
      }else{
        Object.assign(state,{dayRows:rows,dayPage:current,dayTotal:total,dayPages:totalPages});
        if(!focusMissing&&query.focusId!=null)state.focus=locate(rows,at.hit);
        // 单凭时间不能排除另一页也有同秒消息。
        if(at?.time&&total===rows.length)state.focus=uniqueTime(rows,at.time);
        emit(at&&state.focus<0?'missing':'ready',scroll||!!at);
      }
    }catch{if(!signal.aborted)emit('error',scroll);}
  }
  function uniqueTime(rows,time){
    const matches=rows.filter(r=>r.time===time);
    return matches.length===1?rows.indexOf(matches[0]):-1;
  }
  async function open(key,at=null){
    if(closed||at?.hit&&(at.hit.date!==key||!state.hits.includes(at.hit)))return;
    target=at;
    if(!at?.hit)reset();
    Object.assign(state,{mode:'day',active:key,dayPage:1,dayRows:[],focus:-1});
    if(readPage)return loadPage(1,at);
    const signal=begin();emit('loading');
    let rows;
    try{rows=days.includes(key)?await read(key,signal):[];}
    catch{if(!signal.aborted)emit('error');return;}
    if(signal.aborted)return;
    state.dayRows=rows;
    if(at?.hit)state.focus=locate(rows,at.hit);
    else if(at?.time)state.focus=uniqueTime(rows,at.time);
    state.dayPage=Math.max(1,Math.floor(state.focus/size)+1);
    emit(at&&state.focus<0?'missing':'ready',!!at);
  }
  const pattern=()=>new RegExp(state.keyword.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'iu');
  function excerpt(row,date,re,index){
    const {text,time,id}=row,name=String(label(row)),pos=text.search(re);
    if(!readPage&&(state.scope==='evidence'?(row.role!=='user'||pos<0):(pos<0&&!re.test(name))))return null;
    const left=Math.max(0,pos-30),right=left+state.keyword.length+85;
    return {date,index,id,check:id==null&&!readPage?fingerprint(row):null,name,time,
      excerpt:(left?'…':'')+text.slice(left,right)+(right<text.length?'…':'')};
  }
  async function more(){
    if(readPage||closed||state.mode!=='results'||state.scanning)return;
    const signal=begin();
    if(!queue.length){queue=failed;failed=[];state.done-=queue.length;}
    const batch=queue.slice(0,2),re=pattern();
    state.scanning=true;emit('scanning');
    const result=await Promise.allSettled(batch.map(async key=>{
      const rows=await read(key,signal);
      if(!signal.aborted)return rows.map((row,index)=>excerpt(row,key,re,index)).filter(Boolean);
    }));
    if(signal.aborted)return;
    result.forEach((r,i)=>{
      if(r.status==='fulfilled')state.hits=state.hits.concat(r.value);
      else failed.push(batch[i]);
    });
    state.hits.sort((a,b)=>b.date.localeCompare(a.date)||b.index-a.index);
    queue.splice(0,batch.length);state.done+=batch.length;state.scanning=false;
    emit('results');
  }
  function search(keyword,scope){
    if(closed)return;
    if(!keyword.trim())return open(state.active);
    cancel();reset();
    if(!readPage)queue=days.filter(key=>scope==='all'||key===state.active);
    Object.assign(state,{mode:'results',keyword:keyword.trim(),scope,total:queue.length,dayRows:[]});
    return readPage?loadPage(1):more();
  }
  function evidence(date,keyword){
    if(closed||!keyword.trim())return open(date);
    state.active=date;return search(keyword,'evidence');
  }
  function back(){if(closed||!state.keyword)return;cancel();retryPage=null;state.mode='results';state.dayRows=[];emit('results',true);}
  function turn(page){
    const results=state.mode==='results';
    const max=readPage?(results?state.resultPages:state.dayPages):Math.ceil((results?state.hits:state.dayRows).length/size);
    if(closed||!Number.isInteger(page)||page<1||page>max)return;
    if(readPage)return loadPage(page,null,true);
    state[results?'resultPage':'dayPage']=page;
    emit(results?'results':'ready',true);
  }
  return {open,search,evidence,more,turn,back,retry:()=>readPage?retryPage?.():open(state.active,target),
    pause(){if(state.scanning){cancel();emit('results');}},close(){closed=true;cancel();}};
}

;
// 经历、锚点和特征共用一份当前页；不把分页结果拼回日常或快照底稿。
function createRecordPageWorkflow(memory,readPage,notify){
  let active, key, state;
  const cache=new Map(),CACHE_TTL=30000;
  function clearCache(){cache.clear()}
  function dispose(){
    active?.abort();
    active=key=state=undefined;
  }
  function load(intent){
    const {category,page,search='',facet,score,date,order,state:filter}=intent;
    const params={kind:category==='features'?'features':'summaries',page,search:search.trim()};
    if(params.kind==='features'){
      if(facet)params.facet=facet;
    }else{
      if(category==='anchors')params.anchorsOnly=true;
      if(score)params.score=score;
      if(filter)params.state=filter;
      if(date)params.date=date;
      params.order=order||'desc';
    }
    const next=JSON.stringify(params);
    if(next===key)return state;
    const hit=cache.get(next);
    if(hit&&Date.now()-hit.at<CACHE_TTL){
      active?.abort();active=undefined;key=next;
      state={...hit.state,rows:hit.state.rows.slice()};return state;
    }
    dispose();key=next;
    active=new AbortController();
    state={phase:'loading',rows:[]};
    request(params,active.signal,next);
    return state;
  }
  async function request(params,signal,cacheKey){
    try{
      // 即使端口同步拒绝，也应先返回加载中状态。
      await Promise.resolve();
      if(signal.aborted)return;
      const result=await readPage(memory,params,{signal});
      if(signal.aborted)return;
      const {page,pageSize,total,totalPages,rows}=result;
      if(![page,pageSize,total,totalPages].every(Number.isSafeInteger)||page<1||pageSize<1||total<0||totalPages<0||page>Math.max(1,totalPages)||!Array.isArray(rows)||rows.length>pageSize)throw Error();
      state={phase:'ready',page,total,totalPages,rows};
      const finalKey=JSON.stringify({...params,page});
      key=finalKey;
      cache.set(finalKey,{state:{...state,rows:rows.slice()},at:Date.now()});
      if(cache.size>40)cache.delete(cache.keys().next().value);
    }catch{
      if(signal.aborted)return;
      state={phase:'error',rows:[]};
    }
    notify(state);
  }
  return {load,dispose,clearCache,params:()=>key&&JSON.parse(key)};
}

;
// 每次仅保留当前分区，不让旧日期的响应覆盖新视图。
function createJournalWorkflow({readPage,readSection}){
 let job,key='',state,featureCache;
 const cache=new Map();
 const CACHE_TTL=30000,CACHE_LIMIT=40;
 function stop(){job?.abort();job=null;key='';state=null}
 function clearCache(){cache.clear();featureCache=null}
 async function featureIndex(memory,signal){
   if(featureCache&&featureCache.id===memory.id&&Date.now()-featureCache.at<60000)return featureCache.rows;
   const result=await readPage(memory,{kind:'featureIndex'},{signal});
   if(!Array.isArray(result?.rows))throw Error('特征索引格式异常');
   featureCache={id:memory.id,at:Date.now(),rows:result.rows};return result.rows;
 }
 function load(memory,params,refresh){
   const next=JSON.stringify([memory.id,params]);
   if(next===key)return state;
   const hit=cache.get(next);
   if(hit&&Date.now()-hit.at<CACHE_TTL){job?.abort();job=null;key=next;state={value:hit.value};return state}
   stop();key=next;job=new AbortController();const {signal}=job;
   const {section,date,month,search,page}=params;
   const read=(kind,options,pageNumber=page)=>readPage(memory,{kind,page:pageNumber,...options},{signal});
   async function allPages(kind,options){
     const first=await read(kind,options,1);
     if(first.totalPages<=1)return first;
     const rest=await Promise.all(Array.from({length:first.totalPages-1},(_,i)=>read(kind,options,i+2)));
     return {...first,rows:[...first.rows,...rest.flatMap(page=>page.rows)]};
   }
   async function project(){
     if(section==='daily'){
       const focusId=params.focusId;
       // 无定位需求时摘要与特征并行读取；定位页需要先知道摘要所在页。
       if(!focusId){
         const [events,facts]=await Promise.all([read('summaries',{date}),read('features',{date},page)]);
         return {events:events.rows,features:facts.rows,pages:Math.max(events.totalPages,facts.totalPages),page:Math.max(events.page,facts.page),eventTotal:events.total,factTotal:facts.total};
       }
       const events=await read('summaries',{date,focusId});
       const target=events.page;
       const facts=await read('features',{date},target);
       return {focusMissing:events.focusMissing,events:target<=events.totalPages?events.rows:[],features:target<=facts.totalPages?facts.rows:[],pages:Math.max(events.totalPages,facts.totalPages),page:Math.max(events.page,facts.page),eventTotal:events.total,factTotal:facts.total};
     }
     if(section==='rings'){
       if(search){
         const [result,facts,user]=await Promise.all([read('summaries',{search}),read('features',{search},params.factPage||1),read('conversations',{search,role:'user'},1)]);
         return {events:result.rows,matchedDays:result.matchedDays,total:result.total,pages:result.totalPages,page:result.page,
           evidence:{factPage:facts.page,facts:facts.rows,factsTotal:facts.total,days:user.matchedDays}};
       }
       if(params.digest){
         const [result,facts]=await Promise.all([allPages('summaries',{month}),featureIndex(memory,signal)]);
         return {events:result.rows,features:facts,matchedDays:result.matchedDays,total:result.total,pages:1,page:1};
       }
       const result=await read('summaries',{month});
       return {events:result.rows,matchedDays:result.matchedDays,total:result.total,pages:result.totalPages,page:result.page};
     }
     if(section==='overview'){
       const [recent,info]=await Promise.all([read('summaries',{page:1}),readSection(memory,section,{signal})]);
       return {...info,events:recent.rows};
     }
     return readSection(memory,section,{signal});
   }
   state={loading:true};
   project().then(value=>{if(!signal.aborted){state={value};cache.set(next,{value,at:Date.now()});if(cache.size>CACHE_LIMIT)cache.delete(cache.keys().next().value);refresh(state)}},()=>{if(!signal.aborted){state={error:true};refresh(state)}});
   return state;
 }
 return {stop,load,clearCache};
}

;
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

;
// 一次挂载对应一个库。版本取自正在阅读的稿件，不在提交前偷偷换基线。
function createNoteWorkflow({memoryId,port}) {
  if (!memoryId || !port) throw Error('缺少笔记端口');
  const seen=new Map();
  const failure='本机草稿无法读取，请检查浏览器存储后重开。';
  function reopen(n) { seen.delete(n.id); }
  function current(n) {
    if (!seen.has(n.id)) {
      try { seen.set(n.id,port.read(memoryId,n.id)); }
      catch { seen.set(n.id,{error:failure}); }
    }
    return seen.get(n.id);
  }
  function image(n,uri) {
    const match=/^sm-image:([a-f0-9]{32})$/.exec(uri);
    if (!match) return null;
    try { return port.image(memoryId,n.id,match[1]); }
    catch { return null; }
  }
  let previewKey,urls;
  function preview(n,text) {
    const refs=[...new Set(Array.from(text.matchAll(/!\[[^\]\n]{1,256}\]\((sm-image:[a-f0-9]{32})\)/g),m=>m[1]))];
    const key=JSON.stringify([n.id,refs]);
    if (key!==previewKey) {
      urls=refs.map(uri=>image(n,uri)).filter(Boolean);
      previewKey=key;
    }
    return urls;
  }
  function editor(n) {
    const base=current(n);
    let busy=false,closed=false,check;
    async function insert(file,live) {
      if (busy || closed || check!==undefined || base.error) return {error:'当前不能插入图片。'};
      busy=true;
      try {
        const ref=await port.upload(memoryId,n.id,file,live);
        if (!ref) return {error:'请选择有效的 PNG、JPEG 或 WebP（最多 2 MB、1600 万像素）。'};
        return {markdown:`\n![插图](sm-image:${ref})\n`};
      } catch { return {error:'图片未保存，请检查本机存储空间后重试。'}; }
      finally { busy=false; }
    }
    function verify() {
      try {
        const fresh=port.read(memoryId,n.id);
        if (fresh.draft?.title!==check?.title || fresh.draft?.text!==check?.text || !!fresh.draft!==!!check) {
          return {verify:true,error:fresh.version===base.version?'未查到本次改动，请保留当前稿件并重新核对。':'其他窗口已更改笔记。当前输入仍在，请先复制，再重开核对。'};
        }
        seen.set(n.id,fresh);closed=true;
        return {saved:true};
      } catch { return {verify:true,error:'正文写入后无法核对。输入已保留，请重新核对。'}; }
    }
    function save(fields) {
      if (busy || closed || base.error) return {error:base.error||'请等待当前操作完成。'};
      if (check!==undefined) return verify();
      const draft=fields===null?null:{title:fields.title.trim(),text:fields.text,revision:n.revision};
      if (draft && (!draft.title || draft.title.length>300)) return {error:'请填写标题，最多 300 字。'};
      let result;
      try { result=port.write(memoryId,n.id,base.version,draft); }
      catch { result='unknown'; }
      if (result==='conflict') return {error:'其他窗口已更改笔记，未覆盖。请先复制当前稿件，再重开核对。'};
      if (result==='rejected') return {error:'正文未保存，请检查本机存储空间后重试。已插入的图片仍在。'};
      check=draft;
      return verify();
    }
    return {insert,save};
  }
  function pending(id,kind) {
    try { return port.pending(memoryId,id,kind); } catch { return false; }
  }
  function toggle(id,kind) {
    try {
      const remove=port.pending(memoryId,id,kind);
      port.request(memoryId,id,kind,remove);
      return remove?'已撤销本机草稿。':'已记入本机草稿，原笔记仍封存。';
    } catch { return '本机存储不可用，未保存。'; }
  }
  return {reopen,current,editor,image,preview,pending,toggle};
}

;
// 默认快照组合入口；正式环境尚无正文版本和附件契约。
function noteSession(memory) {
  if (!window.MemoryMockCore || window.MemoryHTTPRoutes || !memory?.id) return null;
  const port=createSnapshotNotePort({store:MemoryStore, prefix:id=>MemoryStore.keys(id).books});
  return createNoteWorkflow({memoryId:memory.id,port});
}

function createSnapshotNotePort({store,prefix,decode=file=>createImageBitmap(file)}) {
  const limit=2*1024*1024;
  const key=(mid,id,kind='note')=>{
    if (!mid || id==null || !String(id)) throw Error('缺少笔记目标');
    return prefix(mid)+kind+':'+encodeURIComponent(id);
  };
  function read(mid,id) {
    const version=store.getItem(key(mid,id));
    if (version===null) return {version,draft:null};
    const draft=JSON.parse(version);
    if (typeof draft?.title!=='string'||typeof draft.text!=='string') throw Error('本机稿损坏');
    return {version,draft};
  }
  function write(mid,id,version,draft) {
    try {
      const k=key(mid,id);
      if (read(mid,id).version!==version) return 'conflict';
      if (draft===null) store.removeItem(k);
      else store.setItem(k,JSON.stringify(draft));
      return 'saved';
    } catch { return 'rejected'; }
  }
  // 每篇独立命名空间；正文内只存随机引用，不接受任意 URL。
  function imageKey(mid,id,ref) {
    if (!/^[a-f0-9]{32}$/.test(ref)) throw Error('插图编号无效');
    return key(mid,id,'image')+':'+ref;
  }
  function signature(type,bytes) {
    const start=String.fromCharCode(...bytes.slice(0,12));
    return type==='image/png' ? start.startsWith('\x89PNG\r\n\x1a\n') :
      type==='image/jpeg' ? start.startsWith('\xff\xd8\xff') :
      type==='image/webp' && start.startsWith('RIFF') && start.slice(8)==='WEBP';
  }
  function image(mid,id,ref) {
    const url=store.getItem(imageKey(mid,id,ref));
    if (!url || url.length>4*Math.ceil(limit/3)+32) return null;
    const m=/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
    if (!m) return null;
    const bytes=atob(m[2]);
    return bytes.length<=limit && signature(m[1],Uint8Array.from(bytes.slice(0,12),c=>c.charCodeAt(0))) ? url : null;
  }
  async function upload(mid,id,file,live) {
    if (!file?.size || file.size>limit) return null;
    const bytes=new Uint8Array(await file.arrayBuffer());
    if (bytes.length!==file.size || !signature(file.type,bytes)) return null;
    let bitmap;
    try { bitmap=await decode(file); }
    catch { return null; }
    const pixels=bitmap.width*bitmap.height;
    bitmap.close();
    if (!pixels || pixels>16000000 || !live()) return null;
    let binary='';
    for (let i=0;i<bytes.length;i+=16384) binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
    const ref=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
    store.setItem(imageKey(mid,id,ref),`data:${file.type};base64,${btoa(binary)}`);
    return ref;
  }
  function pending(mid,id,kind) { return store.getItem(key(mid,id,kind))!==null; }
  function request(mid,id,kind,remove) {
    if (remove) store.removeItem(key(mid,id,kind));
    else store.setItem(key(mid,id,kind),JSON.stringify({request:'visible'}));
  }
  return {read,write,image,upload,pending,request};
}

;
// 端口只读档案和任务；被受理不代表已生成，任何不确定状态都只重新查询。
function createDreamWorkflow({memoryId,port,schedule=setTimeout,cancel=clearTimeout}) {
  if(!memoryId||!port)throw Error('织梦不可用');
  let state={phase:'loading',rows:[],day:''},timer,listener,checking=false;
  const active=['accepted','queued','running'];
  function publish(next){
    state={...state,...next};
    state.canStart=['idle','completed','failed','rejected'].includes(state.phase);
    cancel(timer);
    if(listener&&active.includes(state.phase))timer=schedule(query,600);
    listener?.(state);
    return state;
  }
  function query(){
    if(checking)return state;
    checking=true;
    let rows=state.rows,task;
    try{
      rows=port.archive(memoryId);
      task=port.latest(memoryId);
      if(task?.phase==='completed'){
        // 终态出现于两次读之间时，再核对一次归属日。
        if(!rows.some(r=>r.id===task.id&&r.date===task.day))rows=port.archive(memoryId);
        if(!rows.some(r=>r.id===task.id&&r.date===task.day))throw Error('档案未同步');
      }
    }catch{
      checking=false;
      const known=task?.phase==='completed'||['refreshFailed','completed'].includes(state.phase);
      return publish({rows,phase:known?'refreshFailed':state.day?'unknown':'readFailed',day:task?.day||state.day});
    }
    checking=false;
    if(!task&&['unknown','refreshFailed',...active].includes(state.phase))return publish({rows,phase:'unknown'});
    return publish({rows,phase:task?.phase||'idle',day:task?.day||''});
  }
  function start(day){
    if(checking||!state.canStart||!/^\d{4}-\d\d-\d\d$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)return state;
    checking=true;
    let receipt;
    try{receipt=port.submit(memoryId,day)}catch{receipt={phase:'unknown',day}}
    checking=false;
    return publish({phase:receipt.phase,day:receipt.day});
  }
  return {
    subscribe(fn){listener=fn;query();return ()=>{if(listener===fn){listener=null;cancel(timer)}}},
    query,start,
    automatic:()=>port.automatic(memoryId),setAutomatic:value=>port.setAutomatic(memoryId,value),
    preferences:()=>port.preferences(memoryId),savePreferences:(version,value)=>port.savePreferences(memoryId,version,value)
  };
}
if(typeof module!=='undefined')module.exports=createDreamWorkflow;

;
// 本机示例只记录开始时间；读取时推导阶段，不运行后台任务，不向快照写入。
function createDreamMock({store,memory,now=Date.now}){
  const keys=store.keys(memory.id),key=keys.simulatedDreams;
  if(!memory.id||!key)throw Error('缺少梦境存储');
  function read(id){
    if(id!==memory.id)throw Error('记忆体不匹配');
    const version=store.getItem(key);
    const value=version===null?{jobs:[]}:JSON.parse(version);
    if(!Array.isArray(value.jobs)||value.jobs.some(j=>!j?.id||!Number.isFinite(j.at)||!j.day))throw Error('示例档案损坏');
    return {value,version};
  }
  function save({value,version}){
    if(store.getItem(key)!==version)throw Error('档案已变化，请重新查询');
    store.setItem(key,JSON.stringify(value));
  }
  function preferences(id){
    const {value}=read(id);
    const prefs=value.prefs??JSON.parse(store.getItem(keys.dream)??'{}');
    if(!prefs||typeof prefs!=='object'||Array.isArray(prefs))throw Error('偏好不可读');
    return {prefs,version:JSON.stringify(prefs)};
  }
  function phase(job){
    const age=now()-job.at;
    return age<750?'accepted':age<1500?'queued':age<3000?'running':'completed';
  }
  return {
    preferences,
    savePreferences(id,version,prefs){
      const record=read(id);
      if(preferences(id).version!==version)throw Error('设置已变化，请重新打开');
      record.value.prefs={...prefs,automaticDream:this.automatic(id)};save(record);
    },
    automatic(id){return !!(read(id).value.auto??preferences(id).prefs.automaticDream??memory.watcherModules?.dream??memory.automaticDream)},
    setAutomatic(id,enabled){
      if(typeof enabled!=='boolean')throw Error('开关值无效');
      const record=read(id);record.value.auto=enabled;save(record);return enabled;
    },
    archive(id){
      return read(id).value.jobs.filter(j=>phase(j)==='completed').map(j=>({id:j.id,date:j.day,title:'示例 · 潮声里的小站',text:'本机模拟示例，未调用模型。\n列车停在海边的小站，检票员把一枚贝壳放进我的掌心。远处响起了潮声。'}));
    },
    latest(id){const job=read(id).value.jobs.at(-1);return job&&{...job,phase:phase(job)}},
    submit(id,day){
      const record=read(id),previous=record.value.jobs.at(-1);
      if(previous&&phase(previous)!=='completed')return {...previous,phase:phase(previous)};
      if(record.value.jobs.some(j=>j.day===day))return {day,phase:'rejected'};
      const job={day,id:`example:${day}`,at:now()};record.value.jobs.push(job);
      try{save(record)}catch{return {day,phase:'rejected'}}
      return {...job,phase:'accepted'};
    }
  };
}
if(typeof module!=='undefined')module.exports=createDreamMock;
if(typeof window!=='undefined')window.MemoryDreams={
  forMemory(memory){
    if(window.MemoryMockCore!==true||window.MemoryHTTPRoutes)throw Error('织梦接口未接入');
    return createDreamWorkflow({memoryId:memory.id,port:createDreamMock({store:MemoryStore,memory})});
  }
};

;
// 正式锚点：按需读取已保存的原文，只有实际修改时才解析旧选区。
function createMessagePicker(memory,event,readPage){
  const chosen=new Map(),original=new Set(event.retainIds||[]);
  let controller;
  function stop(){controller?.abort()}
  async function load(kind,date,page){
    stop();controller=new AbortController();const signal=controller.signal;
    const params=kind==='retained'?{kind,id:event.id,page}:{kind:'conversations',date,page};
    const value=await readPage(memory,params,{signal});signal.throwIfAborted();
    if(value.rows.some(r=>!r.id))throw Error('消息缺少稳定标识');
    return value;
  }
  async function begin(){
    if(!original.size)return;
    const initial=new Map();
    for(let page=1;;page++){
      const result=await load('retained',null,page);
      if(result.missing||result.page!==page||result.total!==original.size)throw Error('原文已变化，请重新核对');
      for(const row of result.rows){if(!original.has(row.id))throw Error('选区已变化');initial.set(row.id,row)}
      if(page>=result.totalPages)break;
    }
    if(initial.size!==original.size)throw Error('原文缺失');
    for(const [id,row] of initial)chosen.set(id,row);
  }
  function toggle(row,on){if(!row?.id)throw Error('未找到消息');if(on)chosen.set(row.id,row);else chosen.delete(row.id)}
  function preview(page){
    const rows=[...chosen.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.timestamp.localeCompare(b.timestamp)||(a.seq-b.seq)||a.id.localeCompare(b.id));
    return {page,totalPages:Math.ceil(rows.length/20),rows:rows.slice((page-1)*20,page*20)};
  }
  return {stop,load,begin,toggle,preview,has:id=>chosen.has(id),ids:()=>[...chosen.keys()]};
}

// 快照没有稳定消息 ID；只接受日期、原数组下标和内容指纹全部一致的引用。
function createRetainPicker({date, saved=[], readDay, fingerprint}) {
  let rows=[], selected=new Set(), ready=false;
  async function read(signal) {
    const day=await readDay(date,signal);
    signal?.throwIfAborted();
    return Promise.all(day.map(async (row,index)=>({row,ref:{date,index,fingerprint:await fingerprint(JSON.stringify([row.id,row.timestamp,row.role,row.text]))}})));
  }
  const present=()=>[...selected].sort((a,b)=>a-b).map(i=>rows[i]);
  const matches=(list,r)=>r.date===date && list[r.index]?.ref.fingerprint===r.fingerprint;
  async function load(signal){
    ready=false;
    rows=await read(signal);
    signal?.throwIfAborted();
    if(!saved.every(r=>matches(rows,r)))throw Error('旧引用已变化，无法安全定位。');
    selected=new Set(saved.map(r=>r.index));ready=true;
    return rows;
  }
  function toggle(index,on){
    if(!ready||!rows[index])throw Error('原文尚未加载');
    if(on)selected.add(index);else selected.delete(index);
  }
  async function verify(signal){
    if(!ready||!selected.size)throw Error('请先选择原文');
    const refs=present().map(r=>r.ref);
    const latest=await read(signal);
    signal?.throwIfAborted();
    if(!refs.every(r=>matches(latest,r)))throw Error('原文已变化，请重新选择。');
    return refs;
  }
  return {load,toggle,present,verify,has:index=>selected.has(index)};
}

;
// 只读兼容旧原型编辑，底稿签名不一致时不套用。新版差量优先，不改写旧键。
function legacySummaryBase(events,raw){
  if(!raw)return events;
  const saved=new Map(JSON.parse(raw));
  return events.map(e=>{
    if(e.kind!=='summaries')return e;
    const patch=saved.get(String(e.id));if(!patch)return e;
    let signature=0;
    for(const c of JSON.stringify([e.date,e.text,e.summaryMode,e.coarseSummary,e.coreTerms,e.eventAnchor,e.retainAnchor,e.retainRange]))signature=(Math.imul(31,signature)+c.charCodeAt(0))|0;
    if(patch._base!==signature)return e;
    const next={...e};
    for(const key of ['text','summaryMode','coarseSummary','coreTerms','retainRange','retainAnchor','eventAnchor'])if(Object.hasOwn(patch,key))next[key]=patch[key];
    if(patch.text!==undefined)next.manualProtected=true;
    // 旧版的删除仅隐藏于本机；在新版中保留恢复入口。
    if(patch.deleted)next.summaryMode='hidden';
    return next;
  });
}
// 仅用于本机模拟。每库一个独立键，每条摘要独立递增版本。
function createSnapshotSummaryPort({store, keyFor}) {
  const nonempty = value => typeof value === 'string' && !!value.trim();
  const fields = new Set(['text','manualProtected','importance','summaryMode','eventAnchor','retainAnchor','retainRefs','retainRange']);
  function check(ok) {
    if (!ok) throw Error('摘要模拟数据异常');
  }
  function validRef(ref) {
    if (!ref || Object.keys(ref).length !== 3 || !nonempty(ref.fingerprint) ||
        !Number.isSafeInteger(ref.index) || ref.index < 0 || typeof ref.date !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(ref.date)) return false;
    const time = Date.parse(ref.date);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === ref.date;
  }
  function validate(patch) {
    check(patch && Object.keys(patch).length && Object.keys(patch).every(k => fields.has(k)));
    if ('text' in patch) check(nonempty(patch.text) && patch.manualProtected === true);
    else if ('manualProtected' in patch) check(patch.manualProtected === true);
    if ('importance' in patch) check(Number.isInteger(patch.importance) && patch.importance >= 1 && patch.importance <= 5);
    if ('summaryMode' in patch) check(['daily','hidden'].includes(patch.summaryMode));
    if ('eventAnchor' in patch) check(typeof patch.eventAnchor === 'boolean');
    if ('retainAnchor' in patch || 'retainRefs' in patch || 'retainRange' in patch) {
      const refs = patch.retainRefs;
      check(patch.retainRange === null && Array.isArray(refs) && patch.retainAnchor === (refs.length > 0));
      for (const ref of refs) check(validRef(ref));
    }
  }
  function read(memoryId) {
    check(nonempty(memoryId));
    const key = keyFor(memoryId);
    check(nonempty(key));
    const raw = store.getItem(key);
    const data = raw == null ? {memoryId, changes:[]} : JSON.parse(raw);
    check(data?.memoryId === memoryId && Array.isArray(data.changes) && Object.keys(data).length === 2);
    const changes = new Map();
    for (const item of data.changes) {
      check(nonempty(item?.id) && !changes.has(item.id) && Object.keys(item).length === 3 &&
        Number.isSafeInteger(item.rev) && item.rev > 0);
      validate(item.patch);
      changes.set(item.id, item);
    }
    return changes;
  }
  function write(memoryId, expected, patch) {
    validate(patch);
    const changes = read(memoryId), saved = [], conflicts = [];
    for (const [id, rev] of expected) {
      const prior = changes.get(id);
      if ((prior?.rev ?? 0) !== rev) {
        conflicts.push(id);
        continue;
      }
      check(nonempty(id) && Number.isSafeInteger(rev + 1));
      changes.set(id, {id, rev:rev + 1, patch:{...prior?.patch, ...patch}});
      saved.push(id);
    }
    if (saved.length) {
      const next = JSON.stringify({memoryId, changes:[...changes.values()]});
      store.setItem(keyFor(memoryId), next);
    }
    return {saved, conflicts, changes};
  }
  return {read, write};
}

;
// 每次打开记忆体建立一个流程。只推进本流程已核对的版本，不能借批量成功绕过冲突。
function createSummaryWorkflow({memoryId, events, port}) {
  const targets = new Set(), blocked = new Set();
  for (const row of events) {
    if (row.kind !== 'summaries' || row.id == null) continue;
    const id = String(row.id);
    if (targets.has(id)) blocked.add(id);
    targets.add(id);
  }
  let changes;
  try { changes = port.read(memoryId); } catch { changes = null; }

  function rows() {
    return events.map(row => {
      if (row.kind !== 'summaries') return row;
      const patch = changes?.get(String(row.id))?.patch;
      return patch ? {...row, ...patch} : row;
    });
  }
  function intent({action, text, on, refs, importance}) {
    const validImportance = Number.isInteger(importance) && importance >= 1 && importance <= 5;
    switch (action) {
      case 'edit': return typeof text === 'string' && text.trim() &&
        (importance === undefined || validImportance) &&
        {text, manualProtected:true, ...(importance === undefined ? {} : {importance})};
      case 'importance': return validImportance && {importance, manualProtected:true};
      case 'hide': return {summaryMode:'hidden'};
      case 'restore': return {summaryMode:'daily'};
      case 'event': return typeof on === 'boolean' && {eventAnchor:on};
      case 'retain': {
        if (typeof on !== 'boolean' || (on && (!Array.isArray(refs) || !refs.length))) return null;
        const retainRefs = on ? refs.map(ref => ({date:ref?.date, index:ref?.index, fingerprint:ref?.fingerprint})) : [];
        return {retainAnchor:on, retainRefs, retainRange:null};
      }
    }
  }
  function submit(request = {}) {
    if (request.confirmed !== true) return {saved:[], failed:[], message:'已取消，未保存'};
    const ids = Array.isArray(request.ids) ? [...new Set(request.ids.map(String))] : [];
    const reject = message => ({saved:[], failed:ids, message});
    if (!changes) return reject('无法读取本机摘要，请重新加载页面');
    if (!ids.length) return reject('请选择摘要');
    const patch = intent(request);
    if (!patch || (['edit', 'importance'].includes(request.action) && ids.length !== 1)) return reject('请检查摘要正文或锚点选择');
    const expected = new Map();
    for (const id of ids) {
      if (targets.has(id) && !blocked.has(id)) expected.set(id, changes.get(id)?.rev ?? 0);
    }
    if (!expected.size) return reject('摘要不存在或版本冲突，请重新加载页面');
    let result;
    try { result = port.write(memoryId, expected, patch); }
    catch { return reject('本机模拟保存失败，请检查输入和本机存储'); }
    for (const id of result.conflicts) {
      blocked.add(id);
      // 展示另一窗口的新稿，但本页不能拿它的版本继续写。
      if (result.changes.has(id)) changes.set(id, result.changes.get(id));
      else changes.delete(id);
    }
    const verified = new Set();
    if (result.saved.length) {
      let current;
      try { current = port.read(memoryId); }
      catch {
        for (const id of result.saved) {
          changes.set(id, result.changes.get(id));
          blocked.add(id);
        }
        return {saved:result.saved, failed:ids.filter(id => !result.saved.includes(id)),
          message:'本机模拟已写入，但刷新失败，请重新加载页面核对'};
      }
      for (const id of result.saved) {
        if (JSON.stringify(current.get(id)) !== JSON.stringify(result.changes.get(id))) {
          blocked.add(id);
          continue;
        }
        changes.set(id, current.get(id));
        verified.add(id);
      }
    }
    const saved = [...verified], failed = ids.filter(id => !verified.has(id));
    const row = ids.length === 1 ? rows().find(item => String(item.id) === ids[0]) : undefined;
    const message = `本机模拟已保存 ${saved.length} 条` +
      (failed.length ? `，${failed.length} 条失败（版本冲突或摘要不可用），请重新加载页面` : '');
    return {saved, failed, row, message};
  }
  return {rows, submit, readable:changes!==null};
}

;
// 正式经历：单条操作按顺序落盘，独立行互不丢点击，重复提交不重发。
function createExperienceWrites(memory,port){
  const selected=new Map(),inflight=new Map();
  const validImportance=v=>Number.isInteger(v)&&v>=1&&v<=5;
  let chain=Promise.resolve();
  function pin(row,on){if(on)selected.set(String(row.id),row.revision);else selected.delete(String(row.id))}
  async function all(params,signal){
    const {rows}=await port.readPage(memory,{...params,kind:'summarySelection',page:undefined},{signal});
    if(!Array.isArray(rows)||rows.some(r=>!r.id||!r.revision))throw Error('选区版本不可用');
    return rows;
  }
  function prepare(input){
    const {confirmed,action,ids:raw,text,row,on,refs,importance}=input||{};
    const ids=Array.isArray(raw)?[...new Set(raw.map(String))]:[];
    const reject=(message,locked=false)=>({saved:[],failed:ids,message,locked});
    if(confirmed!==true||!ids.length)return {reject:reject('未提交')};
    const anchor=action==='event'||action==='retain';
    if(anchor&&(ids.length!==1||!row?.anchorRevision||typeof on!=='boolean'||(action==='retain'&&on&&!refs?.length)))return {reject:reject('请重新核对锚点和选择')};
    if(action==='edit'&&(ids.length!==1||typeof text!=='string'||!text.trim()))return {reject:reject('请检查经历正文')};
    if(action==='importance'&&(ids.length!==1||!validImportance(importance)))return {reject:reject('请选择 1 到 5 的重要度')};
    if((action==='edit'||action==='importance')&&importance!==undefined&&!validImportance(importance))return {reject:reject('请选择 1 到 5 的重要度')};
    if(!anchor&&!['edit','hide','restore','importance'].includes(action))return {reject:reject('请检查摘要操作')};
    const items=ids.map(id=>({id,revision:row&&String(row.id)===id?row.revision:selected.get(id),action,
      ...(action==='edit'?{text}:{}),...(importance!==undefined?{importance}:{})}));
    if(items.some(i=>!i.revision))return {reject:reject('版本不可用，请刷新后核对',true)};
    return {input:{action,ids,text,row,on,refs,importance,items},anchor};
  }
  async function readRow(id){
    try{
      const result=await port.readPage(memory,{kind:'summaries',focusId:String(id)});
      if(!Array.isArray(result?.rows))return null;
      return result.rows.find(r=>String(r.id)===String(id))||null;
    }catch{return null}
  }
  async function execute(planned){
    const {action,ids,row,on,refs,items}=planned.input,anchor=planned.anchor;
    const reject=(message,locked=false)=>({saved:[],failed:ids,message,locked});
    let result;
    try{
      result=anchor?await port.pin(memory,{id:row.id,revision:row.revision,anchorRevision:row.anchorRevision,type:action,enabled:on,...(refs?{messageIds:refs}:{})}):await port.revise(memory,items);
    }catch(error){
      if(error.unsubmitted)return reject('提交被拒绝，请核对输入和权限');
      const fresh=ids.length===1?await readRow(ids[0]):null;
      return fresh?{saved:[],failed:ids,row:fresh,locked:false,unknown:true,message:'提交结果未确认，已重新读取当前状态，不会自动重试'}:
        reject('提交结果未知，请重新加载核对，不要重复提交',true);
    }
    const {saved,failed}=result||{},returned=Array.isArray(saved)&&Array.isArray(failed)?[...saved,...failed]:[];
    if(!result||result.memoryId!==memory.id||returned.length!==ids.length||new Set(returned).size!==ids.length||returned.some(id=>!ids.includes(id))){
      const fresh=ids.length===1?await readRow(ids[0]):null;
      return fresh?{saved:[],failed:ids,row:fresh,locked:false,unknown:true,message:'提交结果未确认，已重新读取当前状态，不会自动重试'}:
        reject('提交结果未知，请重新加载核对，不要重复提交',true);
    }
    for(const id of returned)selected.delete(id);
    let fresh=saved.length&&ids.length===1?await readRow(ids[0]):null,calendar,calendarFailed=false;
    if(anchor&&saved.length){
      try{calendar=await port.readPage(memory,{kind:'calendar'})}
      catch{calendarFailed=true}
    }
    if(failed.length&&ids.length===1&&!fresh)fresh=await readRow(ids[0]);
    let locked=false;
    if(failed.length)locked=!fresh;
    if(saved.length&&!fresh){locked=true}
    let message=`已保存 ${saved.length} 条`+(failed.length?`，${failed.length} 条冲突或已移除，请核对后重试`:'');
    if(saved.length&&!fresh)message='已保存，但刷新失败，请重新加载核对';
    if(calendarFailed)message='已保存，但统计刷新失败，请重新加载核对';
    return {saved,failed,row:fresh,calendar,locked,message};
  }
  function submit(input){
    const planned=prepare(input);
    if(planned.reject)return Promise.resolve(planned.reject);
    const {items,action,ids,text,on,refs,importance}=planned.input;
    const key=JSON.stringify({action,ids,text,on,refs,importance,revisions:items.map(i=>i.revision)});
    if(inflight.has(key))return inflight.get(key);
    const task=chain.then(()=>execute(planned)).finally(()=>inflight.delete(key));
    inflight.set(key,task);chain=task.catch(()=>{});
    return task;
  }
  return {remote:true,rows:()=>[],pin,all,submit,get busy(){return inflight.size>0}};
}

;
// 摘要卡片与经历审阅共用的纯展示与交互组件。只通过注入的会话、信号和回调工作。
window.SummaryCard=(()=>{
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const hasOwn=(value,key)=>Object.prototype.hasOwnProperty.call(value||{},key);
 function flags(e){
   const hidden=e.summaryMode==='hidden';
   return `${esc(e.date)} ${esc(e.time)}${hidden?'<span class="summary-flag"> · 已隐藏</span>':''}${e.manualProtected?'<span class="summary-flag"> · 人工稿</span>':''}`;
 }
 function card(e,{remote=false,trace=null}={}){
   const id=String(e.id),hidden=e.summaryMode==='hidden';
   return `<div class="st-list-item" data-ex-id="${esc(id)}"><article class="st-card sm-reading sm-sheet ex-row">
     <header><span data-row-flags>${flags(e)}</span><span class="sm-rank">重要度 ${esc(e.importance??'—')}</span><button type="button" data-edit>编辑摘要</button></header>
     <div class="sm-body" data-summary-text>${esc(e.text)}</div>
     ${e.coarseSummary?`<details><summary>旧版精简文本</summary><div class="sm-body">${esc(e.coarseSummary)}</div></details>`:''}
     <div class="ex-quick"><label><input type="checkbox" data-quick="retain" ${e.retainAnchor?'checked':''}>常驻原文</label><button type="button" data-see-retain ${remote&&e.retainAnchor?'':'hidden'}>查看原文</button><label><input type="checkbox" data-quick="event" ${e.eventAnchor?'checked':''}>常驻经历</label><label><input type="checkbox" data-quick="hidden" ${hidden?'checked':''}>隐藏经历</label><span data-row-pending role="status"></span>${typeof trace==='function'?trace(e):trace||''}</div>
     </article></div>`;
 }
 function failure(message,signal){
   const d=document.createElement('dialog');d.className='ex191 ex-save-fail';d.setAttribute('aria-label','保存失败');
   d.innerHTML=`<header><strong>保存失败</strong></header><section><p>${esc(message||'请求未成功。')}</p><p class="ex191-meta">请检查网络连接、登录状态，或摘要是否已在其他窗口被修改。确认后再重新操作。</p></section><footer><button type="button" data-ok>知道了</button></footer>`;
   const close=()=>d.close();d.querySelector('[data-ok]').onclick=close;
   signal?.addEventListener('abort',close,{once:true});
   d.addEventListener('close',()=>{signal?.removeEventListener('abort',close);d.remove();},{once:true});
   document.body.append(d);d.showModal();
 }
 function dialog(title,action,signal){
   const d=document.createElement('dialog');d.className='ex191';d.setAttribute('aria-label',title);
   d.innerHTML=`<header><button data-cancel>取消</button><strong>${title}</strong><button data-save>${action}</button></header><section class="ex191-edit"></section><p class="ex191-error" role="alert"></p>`;
   d.querySelector('[data-cancel]').onclick=()=>d.close();
   const close=()=>d.close();signal?.addEventListener('abort',close,{once:true});
   d.addEventListener('close',()=>{signal?.removeEventListener('abort',close);d.remove();});
   document.body.append(d);d.showModal();return d;
 }
 function bind(el,options){
   const session=options.session,signal=options.signal;
   if(!session||!signal)throw Error('摘要组件缺少会话或取消信号');
   const findRow=options.findRow,rowMatches=options.rowMatches||(()=>true),removeFromView=options.removeFromView||(()=>{});
   const isActive=options.isActive||(()=>el.isConnected&&!signal.aborted);
   const defer=options.defer||((fn,ms)=>{const handle=setTimeout(fn,ms);return ()=>clearTimeout(handle)});
   const pendingIds=new Set(),quickStates=new Map();
   const FLUSH_MS=800;
   let flushTimer=null;
   const previousState=row=>Object.fromEntries(['text','importance','manualProtected','summaryMode','eventAnchor','retainAnchor','retainIds','retainRange'].map(k=>[k,row[k]]));
   const snapshotRow=row=>({...row,retainIds:Array.isArray(row.retainIds)?[...row.retainIds]:row.retainIds});
   const activeUI=()=>isActive()&&el.isConnected&&!signal.aborted;
   const readOnly=()=>!!session.readOnly||!el.isConnected||signal.aborted;
   const rowEl=id=>[...el.querySelectorAll('.st-list-item[data-ex-id]')].find(n=>n.dataset.exId===String(id));
   function quickFor(row){
     const id=String(row.id);let state=quickStates.get(id);
     if(!state){state={row,base:snapshotRow(row),desired:{}};quickStates.set(id,state)}
     return state;
   }
   function nextDiff(state){
     const d=state.desired,b=state.base;
     if(d.hidden!==undefined&&((b.summaryMode==='hidden')!==d.hidden))return {action:d.hidden?'hide':'restore'};
     if(d.eventAnchor!==undefined&&!!b.eventAnchor!==d.eventAnchor)return {action:'event',on:d.eventAnchor};
     if(d.retainAnchor!==undefined&&!!b.retainAnchor!==d.retainAnchor)return {action:'retain',on:d.retainAnchor};
     return null;
   }
   function applyDesired(state){
     const row=state.row,d=state.desired,b=state.base;
     if(d.hidden!==undefined)row.summaryMode=d.hidden?'hidden':(b.summaryMode==='hidden'?'daily':b.summaryMode);
     if(d.eventAnchor!==undefined)row.eventAnchor=d.eventAnchor;
     if(d.retainAnchor!==undefined){row.retainAnchor=d.retainAnchor;if(!d.retainAnchor){row.retainIds=[];row.retainRange=null}}
   }
   function scheduleFlush(){
     if(flushTimer)return;
     flushTimer=defer(()=>{flushTimer=null;for(const id of [...quickStates.keys()])runRow(id)},FLUSH_MS);
   }
   async function runRow(id,immediate=false){
     const state=quickStates.get(id);if(!state)return;
     if(state.inflight)return state.inflight;
     const startVersion=state.version||0;
     const task=(async()=>{
       while(quickStates.get(id)===state){
         const diff=nextDiff(state);
         if(!diff){
           quickStates.delete(id);
           if(activeUI()){const current=findRow(id)||state.row;paintRow(current);if(!rowMatches(current))removeFromView(current)}
           break;
         }
         const row=state.row,intent={ids:[id],action:diff.action,...(diff.on!==undefined?{on:diff.on}:{})};
         let result;
         try{
           const request=session.submit({...intent,row,confirmed:true});
           result=session.remote?await request:request;
         }catch{
           quickStates.delete(id);
           if(activeUI()){if(session.remote)Object.assign(row,state.base);paintRow(row)}
           failure('保存结果未核实，已恢复为原来的状态。请检查网络连接、登录状态，或摘要是否已在其他窗口被修改。',signal);
           break;
         }
         if(result.calendar)options.onCalendar?.(result);
         if(result.row)Object.assign(state.row,result.row);
         if(result.saved?.includes(id)){
           if(session.remote&&!result.row){
             state.row._needsReload=true;quickStates.delete(id);
             if(activeUI())paintRow(state.row);
             failure(result.message||'已保存，但刷新失败，请重新加载核对。',signal);
             break;
           }
           state.base=snapshotRow(state.row);applyDesired(state);options.onMutated?.();
           if(activeUI()){
             const current=findRow(id)||state.row;
             if(current!==state.row){Object.assign(current,state.row);state.row=current}
             paintRow(state.row,'',true);
           }
           if(!immediate&&(state.version||0)!==startVersion){scheduleFlush();break}
           continue;
         }
         quickStates.delete(id);
         if(!result.row&&session.remote)Object.assign(state.row,state.base);
         if(activeUI()){
           const current=findRow(id)||state.row;
           if(current!==state.row)Object.assign(current,state.row);
           paintRow(current);
           if(result.row&&!rowMatches(current))removeFromView(current);
         }
         failure(result.message||'保存失败，请检查后重试。',signal);
         break;
       }
     })().finally(()=>{if(state.inflight===task)delete state.inflight});
     state.inflight=task;return task;
   }
   async function flushRowNow(id){
     while(quickStates.has(id)){
       const state=quickStates.get(id);
       await runRow(id,true);
       if(quickStates.get(id)===state&&!state.inflight&&!nextDiff(state)){quickStates.delete(id);break}
     }
   }
   function paintRow(row,status='',busy=false){
     const item=rowEl(row.id);if(!item)return;
     const card=item.querySelector('.ex-row');if(!card)return;
     const flags=card.querySelector('[data-row-flags]');if(flags)flags.innerHTML=flagsFor(row);
     const rank=card.querySelector('.sm-rank');if(rank)rank.textContent=`重要度 ${row.importance??'—'}`;
     const body=card.querySelector('[data-summary-text]');if(body)body.textContent=row.text??'';
     for(const box of card.querySelectorAll('[data-quick]'))box.checked=box.dataset.quick==='retain'?!!row.retainAnchor:box.dataset.quick==='event'?!!row.eventAnchor:row.summaryMode==='hidden';
     const see=card.querySelector('[data-see-retain]');if(see)see.hidden=!(session.remote&&row.retainAnchor);
     const pending=card.querySelector('[data-row-pending]');if(pending)pending.textContent=status;
     card.classList.toggle('is-pending',busy);card.setAttribute('aria-busy',String(busy));
     for(const node of card.querySelectorAll('[data-quick],[data-edit],[data-see-retain]'))node.disabled=!!row._needsReload;
   }
   const flagsFor=flags;
   if(readOnly()){
     el.querySelectorAll('[data-edit]').forEach(n=>n.remove());
     el.querySelectorAll('.ex-quick label').forEach(label=>{
       const box=label.querySelector('[data-quick]');
       if(box.checked&&box.dataset.quick!=='hidden'){const span=document.createElement('span');span.textContent=label.textContent;label.replaceWith(span)}
       else label.remove();
     });
   }
   function applyOptimistic(row,intent){
     if(intent.action==='edit'){
       row.text=intent.text;if(intent.importance!==undefined)row.importance=intent.importance;
       row.manualProtected=true;if(session.remote&&row.summaryMode!=='hidden')row.summaryMode='daily';
     }else if(intent.action==='importance'){row.importance=intent.importance;row.manualProtected=true}
     else if(intent.action==='event')row.eventAnchor=intent.on;
     else if(intent.action==='hide')row.summaryMode='hidden';
     else if(intent.action==='restore')row.summaryMode='daily';
     else if(intent.action==='retain'){row.retainAnchor=intent.on;if(intent.on)row.retainRange=null;else{row.retainIds=[];row.retainRange=null}}
   }
   async function save(intent,dialogEl,{quick=false,previous=null,row=null}={}){
     if(readOnly())return;
     const id=String(intent.ids[0]),target=row||findRow(id);if(!target)return;
     const rollback=previous||previousState(target);
     if(dialogEl){applyOptimistic(target,intent);dialogEl.close()}
     pendingIds.add(id);paintRow(target,'',true);
     let result;
     try{
       const request=session.submit({...intent,row:target,confirmed:true});
       result=session.remote?await request:request;
       if(result.calendar)options.onCalendar?.(result);
       if(!session.remote)options.onSnapshotRefresh?.();
       const current=findRow(id)||target;
       if(result.row)Object.assign(current,result.row);
       const saved=result.saved?.includes(id);
       if(saved){
         options.onMutated?.();
         if(session.remote&&!result.row)current._needsReload=true;
         paintRow(current);if(!rowMatches(current))removeFromView(current);
         if(session.remote&&!result.row)failure(result.message||'已保存，但刷新失败，请重新加载核对。',signal);
       }else{
         if(!result.row&&session.remote)Object.assign(current,rollback);
         if((result.unknown||result.locked)&&!result.row)current._needsReload=true;
         paintRow(current);if(result.row&&!rowMatches(current))removeFromView(current);
         failure(result.message||'保存失败，请检查后重试。',signal);
       }
     }catch{
       const current=findRow(id)||target;
       if(!session.remote)options.onSnapshotRefresh?.();
       else if(!result?.row)Object.assign(current,rollback);
       paintRow(current);failure('保存结果未核实，已恢复为原来的状态。请检查网络连接、登录状态，或摘要是否已在其他窗口被修改。',signal);
     }finally{pendingIds.delete(id)}
   }
   if(options.onKeydown)el.onkeydown=options.onKeydown;
   signal.addEventListener('abort',()=>{if(flushTimer){flushTimer();flushTimer=null}for(const id of [...quickStates.keys()])runRow(id,true)},{once:true});
   el.onchange=async ev=>{
     const t=ev.target;
     if(options.onChange?.(t,ev))return;
     if(!t.matches('[data-quick]')||readOnly())return;
     const id=String(t.closest('[data-ex-id]')?.dataset.exId),e=findRow(id),op=t.dataset.quick;
     if(!e)return;
     if(pendingIds.has(id)){paintRow(e,'',true);return}
     if(op==='retain'){
       if(t.checked){
         t.checked=false;
         if(quickStates.has(id)){await flushRowNow(id);if(readOnly())return}
         const open=options.openRetain;if(!open){t.checked=false;return}
         return open(findRow(id)||e,save);
       }
       if(!session.remote){const previous=previousState(e),intent={ids:[id],action:'retain',on:false};applyOptimistic(e,intent);return save(intent,null,{quick:true,previous,row:e})}
       const state=quickFor(e);state.version=(state.version||0)+1;state.desired.retainAnchor=false;applyDesired(state);paintRow(e,'',true);scheduleFlush();return;
     }
     if(!session.remote){const previous=previousState(e),intent=op==='event'?{ids:[id],action:'event',on:t.checked}:{ids:[id],action:t.checked?'hide':'restore'};applyOptimistic(e,intent);return save(intent,null,{quick:true,previous,row:e})}
     const state=quickFor(e);state.version=(state.version||0)+1;
     if(op==='event')state.desired.eventAnchor=t.checked;else state.desired.hidden=t.checked;
     applyDesired(state);paintRow(e,'',true);scheduleFlush();
   };
   el.onclick=async ev=>{
     const b=ev.target.closest('button');if(!b)return;
     if(options.onClick?.(b,ev))return;
     let e=findRow(b.closest('[data-ex-id]')?.dataset.exId);if(!e)return;
     const id=String(e.id);
     if(pendingIds.has(id))return;
     if(quickStates.has(id)&&(b.hasAttribute('data-see-retain')||b.hasAttribute('data-edit'))){
       await flushRowNow(id);if(readOnly())return;e=findRow(id)||e;
     }
     if(b.hasAttribute('data-see-retain')){
       const open=options.openRetain;if(open)return open(e,save);return;
     }
     if(b.hasAttribute('data-edit')){
       if(readOnly())return;
       const d=dialog('编辑摘要',session.remote?'保存':'保存到模拟库',signal),panel=d.querySelector('section');
       const originalImportance=Number.isInteger(Number(e.importance))?Number(e.importance):null;
       panel.innerHTML=`<label>正文<textarea data-edit-text rows="9" aria-label="经历正文"></textarea></label>
         <label class="ex191-line"><span>重要度</span><select data-edit-importance aria-label="重要度">${originalImportance===null?'<option value="">未设置</option>':''}${[1,2,3,4,5].map(n=>`<option value="${n}" ${n===originalImportance?'selected':''}>${n}</option>`).join('')}</select></label>
         <p class="ex191-meta">1 最低 · 5 最高。改正文或重要度都会作为人工稿保留。</p>`;
       const text=panel.querySelector('[data-edit-text]'),importance=panel.querySelector('[data-edit-importance]');
       text.value=e.text;text.focus();
       d.querySelector('[data-save]').onclick=()=>{
         const nextText=text.value.trim(),raw=importance.value,nextImportance=raw===''?undefined:Number(raw);
         if(!nextText){d.querySelector('[role=alert]').textContent='正文不能为空';return}
         const textChanged=nextText!==String(e.text).trim(),importanceChanged=nextImportance!==undefined&&nextImportance!==originalImportance;
         if(!textChanged&&!importanceChanged){d.close();return}
         if(!textChanged)return save({ids:[id],action:'importance',importance:nextImportance},d);
         return save({ids:[id],action:'edit',text:nextText,...(nextImportance!==undefined?{importance:nextImportance}:{})},d);
       };
     }
   };
 }
 return {flags,card,failure,dialog,bind};
})();
// 正式原文选择器：只依赖注入的记忆体、会话、日期和保存回调。
window.SummaryRetain=(()=>{
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function openFormal(e,ctx){
   const {memory,session,dates=[],conversationLabel=row=>row.role==='user'?'用户':'助手',save,signal}=ctx;
   const picker=MemoryExperienceService.picker(memory,e);
   const d=SummaryCard.dialog('常驻原文','预览选择',signal),panel=d.querySelector('section');
   const $=s=>d.querySelector(s),submit=$('[data-save]'),error=$('[role=alert]');
   panel.className='ex191-picker';
   const dayDates=[...new Set([...dates,e.date])].filter(Boolean).sort();
   let mode=e.retainAnchor?'retained':'conversations',date=e.date,page=1,rows=[];
   d.addEventListener('close',picker.stop,{once:true});
   panel.innerHTML=`<p class="ex191-meta">${e.retainAnchor&&!e.retainIds?.length?'旧时间范围锚点。重新选择并确认后才会替换。':'只保留勾选的消息，切换日期不清空选择。'}</p>
     <div class="ex191-tools"><select aria-label="原文日期" data-retain-date>${dayDates.map(v=>`<option ${v===date?'selected':''}>${esc(v)}</option>`).join('')}</select><button data-change>修改选择</button><span></span></div>
     <div class="ex191-messages"></div><div class="ex191-pages"><button data-prev>上一页</button><span></span><button data-next>下一页</button></div>`;
   const list=$('.ex191-messages'),select=$('[data-retain-date]'),change=$('[data-change]');
   function count(){const n=picker.ids().length;$('.ex191-tools span').textContent=mode==='retained'?'已保存':`已选 ${n} 条`;submit.disabled=mode==='retained'||!n}
   async function paint(){
     panel.inert=true;submit.disabled=true;list.textContent='读取中…';error.textContent='';
     select.hidden=mode!=='conversations';change.hidden=!select.hidden;submit.hidden=mode==='retained';submit.textContent=mode==='preview'?'确认保存':'预览选择';
     try{
       const result=mode==='preview'?picker.preview(page):await picker.load(mode,date,page);
       if(!d.open)return;
       rows=result.rows;page=result.page;
       if(result.missing)error.textContent=`有 ${result.missing} 条原文已缺失，请核对。`;
       list.innerHTML=rows.map((row,i)=>`<label>${mode==='conversations'?`<input type="checkbox" data-index="${i}" ${picker.has(row.id)?'checked':''}>`:''}<span><small>${esc(row.date)} · ${esc(row.time)} · ${esc(conversationLabel(row))}</small>${esc(row.text)}</span></label>`).join('')||'暂无原文';
       list.scrollTop=0;$('.ex191-pages span').textContent=`${page} / ${Math.max(1,result.totalPages)}`;
       $('[data-prev]').disabled=page<=1;$('[data-next]').disabled=page>=result.totalPages;count();
     }catch{list.textContent='读取失败，请关闭后重试。'}finally{panel.inert=false}
   }
   select.onchange=()=>{date=select.value;page=1;paint()};
   $('[data-prev]').onclick=()=>{page--;paint()};$('[data-next]').onclick=()=>{page++;paint()};
   list.onchange=ev=>{picker.toggle(rows[Number(ev.target.dataset.index)],ev.target.checked);count()};
   change.onclick=async()=>{
     if(mode==='retained'){
       panel.inert=true;
       try{await picker.begin()}catch{error.textContent='无法核对旧选区，请关闭后重新读取。';return}finally{panel.inert=false}
     }
     mode='conversations';page=1;paint();
   };
   submit.onclick=()=>{
     if(mode==='preview'){panel.inert=true;return save({ids:[String(e.id)],action:'retain',on:true,refs:picker.ids()},d)}
     mode='preview';page=1;paint();
   };
   paint();
 }
 return {openFormal};
})();

;
// 快照没有场景模板。以下为自编示例，不代表实际挖掘配置。
function createSnapshotPromptPort({store, keyFor}) {
  const examples = {
    summary:'根据 {aiName} 与 {userName} 的对话，按时间概述重要事件和已确认的决定。\n关系背景仅供参考：{relationshipTimeline}',
    feature:'阅读摘要，列出 {userName} 明确表达的偏好，并注明依据。不要推测{subjectPronoun}未表达的意图。',
  };
  const variables = new Set(['aiName', 'userName', 'subjectPronoun', 'relationshipTimeline']);
  const nonempty = value => typeof value === 'string' && !!value.trim();
  function validate(id, task, text) {
    if (!nonempty(id) || typeof task !== 'string' || !Object.hasOwn(examples, task)) return '记忆体或任务无效';
    if (!nonempty(text)) return '提示词不能为空';
    if (text.length > 100000) return '提示词不能超过 100000 个字符';
    // 与 CLI 一致：只识别单层命中的变量，不把 JSON 等其他大括号当成占位符。
    for (const [, name] of text.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)) {
      if (!variables.has(name)) return `未知提示词变量：{${name}}`;
    }
    return '';
  }
  function load(id, task) {
    if (validate(id, task, examples[task])) throw Error('无效提示词目标');
    const key = keyFor(id, task);
    if (!nonempty(key)) throw Error('无效存储键');
    const raw = store.getItem(key);
    const version = JSON.stringify([id, task, raw]);
    if (raw === null) return {key, version, rev:0, text:examples[task]};
    const row = JSON.parse(raw);
    if (typeof raw !== 'string' || row?.id !== id || row.task !== task || Object.keys(row).length !== 4 ||
        !Number.isSafeInteger(row.rev) || row.rev < 1 || validate(id, task, row.text)) throw Error('提示词数据异常');
    return {key, version, rev:row.rev, text:row.text};
  }
  function read(id, task) {
    const {version, rev, text} = load(id, task);
    return {version, text, defaultText:examples[task], source:rev ? '本机模拟草稿' : '模拟示例'};
  }
  function write(id, task, text, version) {
    if (validate(id, task, text)) return 'rejected';
    try {
      const current = load(id, task);
      if (current.version !== version) return 'conflict';
      const rev = current.rev + 1;
      if (!Number.isSafeInteger(rev)) return 'rejected';
      const next = JSON.stringify({id, task, rev, text});
      store.setItem(current.key, next);
      try { return store.getItem(current.key) === next ? 'saved' : 'unknown'; }
      catch { return 'unknown'; }
    } catch { return 'rejected'; }
  }
  return {read, validate, write};
}

;
// 同步提示词编辑。版本跟随打开时的草稿，保存前不能用最新版本替换它。
function createPromptWorkflow({memoryId, port}) {
  function targetError(task) {
    if (typeof memoryId !== 'string' || !memoryId.trim()) return '请选择记忆体';
    return task === 'summary' || task === 'feature' ? '' : '无法识别提示词对应的任务';
  }
  function validate(task, text) {
    const error = targetError(task);
    if (error) return error;
    try {
      const result = port.validate(memoryId, task, text);
      if (typeof result === 'string') return result;
    } catch {}
    return '无法校验提示词，请重新读取';
  }
  function read(task) {
    const error = targetError(task);
    if (!error) {
      try {
        const row = port.read(memoryId, task);
        if (!row.error && [row.version, row.source].every(v => typeof v === 'string' && v.trim()) &&
            !validate(task, row.text) && !validate(task, row.defaultText)) return row;
      } catch {}
    }
    return {text:'', defaultText:'', source:'', version:null, error:error || '无法读取提示词，请检查存储后重新打开'};
  }
  function save(task, text, version) {
    const error = validate(task, text);
    if (error) return {ok:false, message:error};
    if (typeof version !== 'string' || !version.trim()) return {ok:false, message:'缺少版本，请重新读取'};
    try {
      const result = port.write(memoryId, task, text, version);
      if (result === 'saved') return {ok:true, message:'已保存本机模拟草稿'};
      if (result === 'conflict') return {ok:false, message:'提示词已更改，请重新读取后再编辑'};
      if (result === 'rejected') return {ok:false, message:'未保存提示词，请检查存储后重新读取'};
    } catch {}
    return {ok:false, message:'保存结果未核实，请重新读取，勿重复提交'};
  }
  return {read, validate, save};
}

// 正式模板与快照草稿隔离；只有同一目标、同一版本的预检成功后才提交。
function createLiveTemplates(memoryId,request){
  const tasks={summary:'feelings',feature:'features'},busy=new Set();
  const labels={scenario:'内置场景','legacy-global':'旧全局自定义',memory:'本库自定义'};
  function validate(task,text){
    if(!Object.hasOwn(tasks,task))return '未知任务';
    if(typeof text!=='string'||!text.trim()||text.length>100000)return '提示词不能为空或超过 100000 个字符';
    for(const [,name] of text.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g))if(!['aiName','userName','subjectPronoun','relationshipTimeline'].includes(name))return `未知变量：${name}`;
    return '';
  }
  async function read(task,signal){
    if(!Object.hasOwn(tasks,task))throw Error('未知任务');
    const row=await request(memoryId,tasks[task],null,signal);
    if(row.memoryId!==memoryId||row.task!==tasks[task]||!row.version||!Object.hasOwn(labels,row.source)||!Object.hasOwn(labels,row.fallbackSource)||[row.text,row.defaultText,row.fallbackText].some(t=>typeof t!=='string'))throw Error('模板响应不完整');
    return {...row,label:labels[row.source],fallbackLabel:labels[row.fallbackSource]};
  }
  async function save(task,text,current,reset,signal){
    const error=validate(task,reset?current.fallbackText:text);
    if(error||!current.version||current.memoryId!==memoryId||current.task!==tasks[task]||busy.has(task))return {message:error||'未提交，请重新核对模板'};
    const input={version:current.version,...(reset?{action:'reset'}:{action:'set',text})};
    let stage='validate';busy.add(task);
    try{
      for(const apply of [false,true]){
        if(signal?.aborted)return {message:'已离开，未提交'};
        if(apply)stage='write';
        const result=await request(memoryId,tasks[task],{...input,apply},apply?undefined:signal);
        if(result.memoryId!==memoryId||result.task!==tasks[task]||result.valid!==true||result.applied!==apply)throw Error();
      }
      stage='read';const row=await read(task,signal);
      if(row.text!==(reset?current.fallbackText:text)||row.source!==(reset?current.fallbackSource:'memory'))throw Error();
      return {ok:true,row,message:reset?'已恢复为'+row.label:'提示词已保存，下次生成时生效'};
    }catch(e){
      if(stage==='read')return {locked:true,message:'已保存，但回读未核实。请重新打开核对。'};
      if([409,412].includes(e.status))return {locked:true,message:'模板已更新，请复制草稿并重新打开核对。'};
      if([401,403,422].includes(e.status))return {message:'未保存，请检查模板和权限。'};
      return stage==='validate'?{message:'校验失败，尚未提交。'}:{locked:true,message:'保存结果未知，请重新打开核对。'};
    }finally{busy.delete(task)}
  }
  return {remote:true,read,validate,save};
}

;
// 记忆体资料固定当前目标；写入后核对真实配置，未知结果只回读，不自动重放。
function createProfileWorkflow(port,target){
 const id=target?.id;
 const genders=['unspecified','female','male'],scenarios=['accompany','coding','study','life-supervision'];
 let busy=false,saved=null,unknown=false;
 const clean=fields=>{
  const label=String(fields?.label??'').trim();
  const aiName=String(fields?.aiName??'').trim();
  const userName=String(fields?.userName??'').trim();
  const userGender=String(fields?.userGender||'unspecified');
  const scenario=String(fields?.scenario||'');
  if(!label)throw Error('请输入名称');
  if(!aiName||!userName)throw Error('请填写双方名字');
  if(!genders.includes(userGender))throw Error('请选择用户性别');
  if(!scenarios.includes(scenario))throw Error('请选择场景');
  return {label,aiName,userName,userGender,scenario};
 };
 const fromConfig=data=>({
  label:String(data?.libraryName||''),aiName:String(data?.ai||''),userName:String(data?.user||''),
  userGender:String(data?.userGender||'unspecified'),scenario:String(data?.scenario||'')
 });
 const same=(a,b)=>['label','aiName','userName','userGender','scenario'].every(key=>a?.[key]===b?.[key]);
 async function read(){
  if(!id)throw Error('未指定目标记忆体');
  const data=await port.read();
  if(data?.memoryId!==id)throw Error('记忆体不一致，请刷新清单');
  return fromConfig(data);
 }
 async function submit(fields){
  if(!id)throw Error('未指定目标记忆体');
  if(busy)throw Error('正在保存，请稍候');
  const input=clean(fields);
  busy=true;
  try{
   if(unknown)return {saved:false,verified:false,unknown:true,message:'上次提交结果未知，请刷新页面核对，本次不会再次写入。'};
   if(!saved||!same(saved,input)){
    let response;
    try{response=await port.save({libraryName:input.label,ai:input.aiName,user:input.userName,userGender:input.userGender,scenario:input.scenario})}
    catch(error){if(error.unsubmitted)throw error;}
    let fresh=null;
    if(response){
     const config=response.config;
     if(response.success===true&&config?.memoryId===id){
      const got=fromConfig(config);
      if(same(got,input))fresh=got;

     }
    }
    if(!fresh){
     try{fresh=await read()}
     catch{
      unknown=true;
      return {saved:false,verified:false,unknown:true,message:'提交结果未知，请刷新页面核对，本次不会自动重试。'};
     }
     if(!same(fresh,input))return {saved:false,verified:false,fields:fresh,message:'保存未确认，已重新读取正式资料，请核对后再试。'};
    }
    saved=fresh;
    port.invalidate?.();
   }
   let rows;
   try{rows=await port.list()}
   catch{return {saved:true,verified:true,fields:saved,retry:true,message:'资料已保存，但清单刷新失败，请刷新核对，勿重复提交。'}}
   if(!Array.isArray(rows))return {saved:true,verified:true,fields:saved,retry:true,message:'资料已保存，但清单格式异常，请刷新核对。'};
   const row=rows.find(item=>item.id===id);
   if(!row)return {saved:true,verified:true,fields:saved,retry:true,message:'资料已保存，但清单中未找到该记忆体，请刷新核对。'};
   if(row.label!==saved.label||String(row.aiName||'')!==saved.aiName||String(row.userName||'')!==saved.userName)
    return {saved:true,verified:false,fields:saved,retry:true,message:'资料已保存，但清单尚未同步，请刷新核对。'};
   return {saved:true,verified:true,fields:saved,rows,message:'资料已保存'};
  }finally{busy=false}
 }
 return {read,submit};
}

;
// 无正式接口时默认使用快照；地址参数不能切换或劫持数据源。
window.MemoryMockCore=!window.MemoryHTTPRoutes;
const MemoryEntry=window.MemoryHTTPRoutes?.readManifest ? {
  source:'正式服务',storeKey:'sm-web-navigation-v1',start:'#/me/memories',
  automation:m=>createAutomationWorkflow(m?.id,{read:window.MemoryHTTPRoutes.automationRead,write:window.MemoryHTTPRoutes.automationWrite}),
  windows:m=>createWindowWorkflow(m.id,{request:window.MemoryHTTPRoutes.windowRequest,invalidate:MemoryAPI.invalidate}),
  access:signal=>createAccessWorkflow(window.MemoryHTTPRoutes.readAccess)(signal),
  catalog:manifest=>manifest.memories,
  create:(_,open)=>open('create'),
  library:target=>createLibraryWorkflow({
    list:async()=> (await MemoryAPI.listMemories()).memories,
    preview:window.MemoryHTTPRoutes.previewLibrary,
    save:window.MemoryHTTPRoutes.saveLibrary,remove:window.MemoryHTTPRoutes.removeLibrary,
    invalidate:MemoryAPI.invalidate
  },target),
  profile:target=>createProfileWorkflow({
    read:()=>window.MemoryHTTPRoutes.readProfile(target.id),
    save:input=>window.MemoryHTTPRoutes.saveProfile(target.id,input),
    list:async()=>{if(!MemoryAPI.listMemories)throw Error('无法刷新记忆体清单');return (await MemoryAPI.listMemories()).memories},
    invalidate:()=>{MemoryAPI.invalidate(target.id);window.Strata?.invalidate?.()}
  },target)
} : {
  source:'快照模拟',storeKey:MemoryStore.shellKey,
  automation:m=>createAutomationWorkflow(m?.id,{snapshot:true,read:async()=>m?{
    memoryId:m.id,readOnly:true,modules:Object.fromEntries(['archive','miner','compression'].map(key=>[key,!!m.watcherModules?.[key]]))
  }:null}),
  windows:m=>createWindowWorkflow(m.id,{readOnly:true,request:async()=>({memoryId:m.id,primaryBindingId:m.bindings?.find(b=>b.primary)?.id,bindings:m.bindings||[]})}),
  access:signal=>createAccessWorkflow(null)(signal),
  catalog:(manifest,saved)=>[...(Array.isArray(manifest)?manifest:manifest.memories||[]),...(saved.created||[])],
  create:open=>open()
};
function miningPromptSession(m){
  if(m?.id&&!m.local&&window.MemoryHTTPRoutes?.template)return createLiveTemplates(m.id,window.MemoryHTTPRoutes.template);
  if(!window.MemoryMockCore||!m?.id)return null;
  const port=createSnapshotPromptPort({store:MemoryStore,keyFor:(id,task)=>MemoryStore.keys(id).prompts+task});
  return createPromptWorkflow({memoryId:m.id,port});
}
const MemoryExperienceService=(()=>{
  function open(m,events){
    if(!window.MemoryMockCore&&MemoryAPI.revise)return createExperienceWrites(m,MemoryAPI);
    if(!window.MemoryMockCore)return {rows:()=>events,readOnly:true};
    const keyFor=id=>MemoryStore.keys(id).simulatedSummaries+':'+encodeURIComponent(m.snapshotAt||m.dataUrl||'local');
    try{
      const base=legacySummaryBase(events,MemoryStore.getItem(MemoryStore.keys(m.id).feelings));
      const flow=createSummaryWorkflow({memoryId:m.id,events:base,port:createSnapshotSummaryPort({store:MemoryStore,keyFor})});
      if(flow.readable)return flow;
    }catch{}
    return {rows:()=>events,readOnly:true,error:'本机摘要草稿无法读取，当前只显示原始快照。'};
  }
  function picker(m,e){
    if(MemoryAPI.pin)return createMessagePicker(m,e,MemoryAPI.readPage);
    return createRetainPicker({date:e.date,saved:e.retainRefs||[],
      readDay:(date,signal)=>MemoryAPI.getDay(m,date,{signal}),
      async fingerprint(text){
        if(!globalThis.crypto?.subtle)throw Error('校验原文需要安全连接，请使用本机预览。');
        const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
        return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
      }
    });
  }
  function preview(m,data){
    if(!window.MemoryMockCore)return data;
    const flow=open(m,data.events);
    if(flow.error)throw Error(flow.error);
    return {...data,events:flow.rows()};
  }
  return {open,picker,preview};
})();

;
// 人格设定和注入预览共享同一套本机覆盖规则。
window.RuleService=(()=>{
  'use strict';
  const ruleKey=id=>MemoryStore.keys(id).rules;
  function withPrefs(r,opts){
    const patch=opts[r.id];return {...r,enabled:patch?.enabled??r.enabled,text:patch?.text??r.text};
  }
  // 组合入口：远端库绝不混入本机补丁；同库共享进行中的写入。
  const route=window.MemoryHTTPRoutes?.rules;
  const sessions=new Map();
  const simulated=!window.MemoryHTTPRoutes;
  function remote(m){return !m.local && !!window.MemoryHTTPRoutes}
  function simulatedPort(m){
    return createSnapshotRulePort({
      store:MemoryStore,
      keyFor:id=>MemoryStore.keys(id).simulatedRules+':'+encodeURIComponent(m.snapshotAt||m.dataUrl||'local'),
      async readBase(id){
        const {rules=[]}=await MemoryAPI.getMemoryData(m);
        const prefs=JSON.parse(MemoryStore.getItem(ruleKey(id))||'{}');
        const drafts=JSON.parse(MemoryStore.getItem(MemoryStore.keys(id).imports)||'[]');
        const extra=drafts.filter(d=>d.type==='rule').map(({id,title,text})=>({id,title,text,enabled:false}));
        return [...rules,...extra].map(r=>withPrefs(r,prefs));
      }
    });
  }
  const unavailable={refresh:async()=>({phase:'readFailed',rows:[],writable:false,message:'规则未接入正式接口。'})};
  function session(m){
    if(!simulated && (!remote(m)||typeof route!=='function'))return unavailable;
    const key=JSON.stringify([m.id,m.snapshotAt,m.dataUrl]);
    if(!sessions.has(key)){
      const port=simulated?simulatedPort(m):createRuleHTTP(route);
      const flow=createRuleWorkflow(m.id,port,id=>MemoryAPI.invalidate(id));
      sessions.set(key,{...flow,simulated});
    }
    return sessions.get(key);
  }
  async function preview(m){
    const result=await session(m).refresh();
    if(result.phase!=='ready')throw Error(result.message||'规则保存中，请稍后重新预览。');
    return result.rows;
  }
  return {remote,session,preview};
})();
