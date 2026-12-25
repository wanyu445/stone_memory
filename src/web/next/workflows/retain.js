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
