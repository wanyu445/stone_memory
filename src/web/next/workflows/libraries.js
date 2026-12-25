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
