// 两个任务各自打开、校验和保存，切换记忆体时清掉旧弹窗。
function bindMiningPrompts(el,flow,label,signal,notify){
  if(!flow)return;
  for(const button of el.querySelectorAll('[data-prompt]')){
    const task=button.dataset.prompt,title=button.querySelector('span').textContent;
    const source=button.querySelector('small');
    function update(){
      const current=flow.read(task);
      source.textContent=current.error?'读取失败':current.source;
      return current;
    }
    async function latest(){
      button.disabled=true;
      try{
        const row=await flow.read(task,signal);
        if(!signal.aborted)source.textContent=row.label;
        return row;
      }catch{source.textContent='读取失败';return {error:'无法读取提示词，请重试'}}
      finally{button.disabled=false}
    }
    if(flow.remote)latest();else update();
    button.onclick=async()=>{
      const current=flow.remote?await latest():update();
      if(signal.aborted||!el.isConnected)return;
      if(current.error){notify(current.error);return;}
      const d=document.createElement('dialog');d.className='ex191 mining-prompt';
      d.setAttribute('aria-label',title);
      d.innerHTML=`<header><button data-cancel>取消</button><strong></strong><button data-save>保存</button></header>
        <section class="ex191-edit">
          <p class="ex191-meta" data-source></p>
          <textarea rows="9" spellcheck="false" aria-describedby="prompt-feedback"></textarea>
          <p id="prompt-feedback" role="status" class="ex191-meta"></p>
          <details><summary>${flow.remote?'查看内置模板':'查看默认示例'}</summary><p data-example></p><button data-use>${flow.remote?'填入内置模板':'填入示例'}</button></details>
          ${flow.remote&&current.source==='memory'?'<details><summary>恢复默认 · 查看恢复后的内容</summary><p data-fallback></p><button data-reset>清除本库自定义</button></details>':''}
          <details><summary>可用变量</summary><p>{aiName} 助手名称<br>{userName} 用户名称<br>{subjectPronoun} 人称代词<br>{relationshipTimeline} 关系时间线</p></details>
          <p class="ex191-meta">${flow.remote?'只影响当前记忆体的后续生成，不会立即运行。':`只保存到此浏览器，不会修改正式配置，也不会${task==='feature'?'提取特征':'生成摘要'}。`}</p>
        </section>`;
      const q=s=>d.querySelector(s),text=q('textarea'),status=q('[role=status]'),save=q('[data-save]');
      q('strong').textContent=title;
      q('[data-source]').textContent=`${label} · ${current.label||current.source}`;
      q('[data-example]').textContent=current.defaultText;
      text.setAttribute('aria-label',title);text.value=current.text;
      function check(){
        const error=flow.validate(task,text.value);
        text.setAttribute('aria-invalid',String(!!error));
        status.className=error?'ex191-error':'ex191-meta';
        status.textContent=error||(text.value===current.text?(flow.remote?'当前生效内容':'当前模拟内容'):'校验通过 · 尚未保存');
        save.disabled=!!error||text.value===current.text;
      }
      check();text.oninput=check;
      q('[data-use]').onclick=()=>{text.value=current.defaultText;check();text.focus();};
      const close=()=>{d.close();d.remove();signal.removeEventListener('abort',close);};
      q('[data-cancel]').onclick=close;
      d.oncancel=e=>{e.preventDefault();close();};
      signal.addEventListener('abort',close,{once:true});
      async function commit(reset){
        if(signal.aborted||!d.open||d.inert)return;
        d.inert=true;status.textContent='正在校验并保存…';
        const result=await flow.save(task,text.value,current,reset,signal);
        if(signal.aborted||!d.open)return;
        d.inert=false;
        if(result.ok){source.textContent=result.row.label;close();notify(result.message);return}
        status.className='ex191-error';status.textContent=result.message;
        if(result.locked){save.disabled=true;text.oninput=null;q('[data-use]').disabled=true;if(q('[data-reset]'))q('[data-reset]').disabled=true}
      }
      if(q('[data-reset]')){
        q('[data-fallback]').textContent=current.fallbackLabel+'\n'+current.fallbackText;
        q('[data-reset]').onclick=()=>{if(confirm(`清除「${label}」的${title}自定义？将使用${current.fallbackLabel}，未保存的输入将丢弃。`))commit(true)};
      }
      save.onclick=()=>{
        if(signal.aborted||!d.open||save.disabled)return;
        if(flow.remote)return commit(false);
        const result=flow.save(task,text.value,current.version);
        if(!result.ok){
          status.className='ex191-error';status.textContent=result.message+' 请先复制未保存内容，再关闭重开。';
          save.disabled=true;text.oninput=null; q('[data-use]').disabled=true;return;
        }
        update();close();notify(result.message);
      };
      el.append(d);d.showModal();
    };
  }
}
