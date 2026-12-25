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
