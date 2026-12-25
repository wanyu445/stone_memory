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
