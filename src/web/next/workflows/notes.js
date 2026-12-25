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
