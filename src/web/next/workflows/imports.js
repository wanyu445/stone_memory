// 切页后已发出的写继续占用同库锁；仅丢弃旧页面的通知。
const pendingFileImports=new Set();
function fileImportFlow(id,port,signal,render){
  const files=[],receipts=[];
  let inventory=null,busy=false,notice='',uncertain=false;
  const ready=()=>files.filter(f=>f.state==='ready');
  const unresolved=()=>uncertain||receipts.some(r=>!r.verified);
  const emit=()=>{
    if(!signal.aborted)render({files,inventory,busy,notice,receipts,locked:unresolved()||!inventory,count:ready().length});
  };
  async function run(message,fn,write=false){
    if(signal.aborted||busy)return;
    if(pendingFileImports.has(id)){notice='本库导入操作尚未完成，请稍后刷新历史。';emit();return}
    if(write&&(!inventory||unresolved()))return;
    busy=true;notice=message;if(write)pendingFileImports.add(id);
    try{emit();await fn()}catch{notice='读取失败，请重新核对。'}finally{
      if(write)pendingFileImports.delete(id);
      busy=false;emit();
    }
  }
  async function refresh(){
    try{
      const data=await port.list();
      if(!Array.isArray(data?.batches))throw Error();
      inventory=data;
      for(const r of receipts){
        if(!r.verified)r.verified=data.batches.some(b=>b.id===r.id&&b.status===r.status);
      }
      notice=uncertain?'提交结果未知，请核对历史，勿重复提交。':unresolved()?'已提交，尚未核对到对应批次，请刷新历史。':receipts.length?'已核对批次。':'';
    }catch{
      inventory=null;
      notice=uncertain?'提交结果未知，历史读取失败，请刷新核对。':receipts.length?'已提交，历史刷新失败，请重新核对。':'历史读取失败，请刷新后再操作。';
    }
  }
  const valid=(p,token)=>p?.token&&(!token||p.token===token)&&Array.isArray(p.rows)&&Number.isInteger(p.page)&&Number.isInteger(p.totalPages);
  function page(f,n){
    return run('正在读取预览…',async()=>{
      if(!ready().includes(f)||n<1||n>f.preview.totalPages)return;
      try{
        const p=await port.page(f.preview.token,n);
        if(!valid(p,f.preview.token)||p.page!==n)throw Error();
        f.preview=p;notice='';
      }catch{f.state='expired';notice='预览失效或读取失败，请重新选择该文件。'}
    });
  }
  function add(input){
    return run('正在逐个识别…',async()=>{
      for(const file of input){
        if(signal.aborted)return;
        const f={name:file.name,state:'invalid'};files.push(f);
        try{
          const p=await port.upload(file);
          if(valid(p)&&!files.some(other=>other.preview?.token===p.token)){f.preview=p;f.state='ready'}
        }catch{/* 单个文件无法识别不影响其余文件。 */}
        emit();
      }
      notice='请核对每个文件，仅导入待确认项。';
    });
  }
  function record(r,kind,name){
    if(!r?.batchId)throw Error();
    receipts.push({id:r.batchId,status:'applied',kind,inserted:r.inserted,duplicates:r.duplicates,name:name||r.sourceName});
  }
  async function submit(kind,key,selection=[]){
    try{
      const result=await port[kind](key);
      if(kind==='revert'){
        if(result?.batchId!==key||!Number.isInteger(result.removed))throw Error();
        receipts.push({id:key,status:'reverted',kind,removed:result.removed});
      }else if(kind==='again'){
        if(result.results?.length!==1||result.failed)throw Error();
        record(result.results[0],kind);
      }else{
        if(result.fileResults?.length!==selection.length)throw Error();
        selection.forEach((file,i)=>{
          const row=result.fileResults[i];
          if(row.status==='applied'){
            record(row.batch,kind,file.name);file.state='submitted';
          }else if(row.status==='not_submitted')file.state='skipped';
          else{uncertain=true;file.state='unknown'}
          file.preview=null;
        });
      }
      return !uncertain;
    }catch(e){
      const rejected=[401,403,404,409,410,422].includes(e?.status);
      uncertain=!rejected;
      for(const file of selection)if(file.state==='ready')file.state=rejected?'rejected':'unknown';
      return false;
    }finally{port.invalidate()}
  }
  async function finish(ok){
    if(signal.aborted)return;
    await refresh();
    if(!ok&&!uncertain)notice='服务拒绝了本次操作，请重新预览。'+notice;
  }
  function apply(){
    return run('正在核对全部待导入文件…',async()=>{
      const selection=ready();if(!selection.length)return;
      // 先定位失效文件；整组凭据由服务端在第一条写入前统一复核并认领。
      for(const f of selection){
        if(signal.aborted)return;
        try{
          const token=f.preview.token;
          if(!valid(await port.page(token,1),token))throw Error();
        }catch{f.state='expired';notice='预览已过期或无法核实，本次未提交任何文件。';return}
      }
      if(signal.aborted)return;
      notice=`正在导入 ${selection.length} 个文件…`;emit();
      await finish(await submit('apply',selection.map(f=>f.preview.token),selection));
    },true);
  }
  function history(kind,b,approve){
    return run('正在核对批次…',async()=>{
      if(!['again','revert'].includes(kind)||!inventory.batches.includes(b)||b.status!=='applied')return;
      let preview;
      if(kind==='revert'){
        preview=await port.inspect(b.id);
        if(preview?.batchId!==b.id||preview.reversible!==true||!Array.isArray(preview.protectedDates)||preview.protectedDates.length||!Number.isInteger(preview.remainingMessages)){
          notice=preview?.protectedDates?.length?'以下日期已生成摘要或正在生成，不能撤回：'+preview.protectedDates.join('、'):'该批次不可撤回。';return;
        }
      }
      if(signal.aborted||!approve(preview)){notice='已取消，未提交。';return}
      await finish(await submit(kind,b.id));
    },true);
  }
  return {add,page,apply,history,refresh:()=>run('正在读取导入历史…',refresh),remove(f){
    if(busy||signal.aborted||!files.includes(f)||['submitted','unknown'].includes(f.state))return;
    files.splice(files.indexOf(f),1);notice='';emit();
  }};
}
