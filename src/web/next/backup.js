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
