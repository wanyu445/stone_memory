// 正式书架：绑定库与操作；写入后只能重新查询，不能用刷新重放提交。
function createBookWorkflow(id,port,live,replace,locks=new Set()){
  let pending=null,uploaded=null;
  const rejected=message=>({error:message});
  async function verify(){
    const {kind,key,revision,unknown,change}=pending;
    try{
      const page=await port.read(id);
      if(!live())return {stale:true};
      const row=(kind==='topic'?page.notebooks:page.notes).find(r=>r.id===key);
      replace(page);
      // 断连的新建没有可靠 ID；不能用同名、同文猜测是否提交。
      const confirmed=key&&row&&(kind==='note'?
        row.revision===revision&&row.visibility===change.visibility&&row.topicId===change.topicId&&
        (row.visibility==='sealed'||(row.text===change.body.trim()&&row.title===change.title.trim())):
        (!change.visibility||row.visibility===change.visibility)&&(!change.name||row.name===change.name)&&
        (change.archived===undefined||row.isArchived===change.archived)&&
        (change.coverPath===undefined||(row.coverPath||'')===change.coverPath));
      if(!confirmed)return {verify:true,error:unknown?'提交结果未知。请核对书架，不要重复提交。':'已保存，但最新版本与提交不一致。请核对书架。'};
      pending=null;return {key,kind};
    }catch{return {verify:true,error:unknown?'提交结果未知，请重新核对。':'已保存，但刷新失败，请重新核对。'}}
  }
  async function commit(intent){
    if(!live())return {stale:true};
    if(locks.has(id))return rejected('还有操作进行中，请稍候。');
    locks.add(id);
    try{
      if(pending)return await verify();
      const {kind,key}=intent;
      if(kind==='verify')return rejected('没有待核对的更改。');
      if(kind==='image'){
        const file=intent.file;
        if(!file?.size||file.size>20*1024*1024||!['image/jpeg','image/png','image/webp'].includes(file.type))return rejected('请选择不超过 20 MB 的 JPG、PNG 或 WebP 图片。');
        try{
          const result=await port.upload(id,key,file);
          if(!live())return {stale:true};
          if(!result?.markdown||!port.image(id,key,result.markdown.split('](').at(-1).slice(0,-1)))throw Error();
          return {markdown:result.markdown};
        }catch(e){return rejected(e.status<500?'图片未上传，请检查格式与大小。':'图片上传结果未知，正文未改动，请勿重复上传。')}
      }
      let change={...intent.change};
      if(kind==='topic'&&key){
        if(!intent.updatedAt)return rejected('缺少笔记本版本，请重开核对。');
        change.expectedUpdatedAt=intent.updatedAt;
        if(intent.cover){
          if(uploaded?.file!==intent.cover||uploaded.key!==key){
            try{
              const asset=await port.upload(id,key,intent.cover);
              if(!live())return {stale:true};
              const path='asset:'+asset.filename;
              if(asset.topicId!==key||!port.cover(id,key,path))throw Error();
              uploaded={key,file:intent.cover,path};
            }catch(e){return rejected(e.status<500?'封面上传失败，设置未提交。':'封面上传结果未知，设置未提交，请勿重复上传。')}
          }
          change.coverPath=uploaded.path;
        }
      }
      if(kind==='note'&&key){
        let current;
        try{current=await port.detail(id,key)}catch{return rejected('无法读取当前版本，尚未提交。')}
        if(!live())return {stale:true};
        if(current?.id!==key||current.topicId!==intent.topicId||!Number.isInteger(intent.revision)||current.revision!==intent.revision)return rejected('此篇已更新，尚未提交。请复制需要保留的草稿，再重开核对。');
        change={title:current.title,body:current.body,tags:current.tags,visibility:current.visibility,...change,topicId:current.topicId,expectedRevision:current.revision};
      }
      if(kind==='note'&&(!change.title?.trim()||!change.body?.trim()))return rejected('请填写标题和正文。');
      let result;
      try{
        result=await port.write(id,kind,key,change);
        if(!result?.id||(key&&result.id!==key))throw Error();
      }catch(e){
        if(e.status>=400&&e.status<500&&e.status!==408)return rejected(e.status===409?'版本冲突，请保留输入并重开核对。':'未保存，请检查权限、名称、归档状态与版本。');
        pending={kind,key,unknown:true,change,revision:intent.revision+1};
        return {verify:true,error:'提交结果未知，请重新核对，不要重复提交。'};
      }
      pending={kind,key:result.id,change,revision:kind==='note'?result.revision:null};
      return await verify();
    }finally{locks.delete(id)}
  }
  return {commit,image:(key,path)=>port.image(id,key,path)};
}
