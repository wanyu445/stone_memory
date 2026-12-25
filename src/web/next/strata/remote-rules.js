// 每次挂载只连接一个流程。异步结果只允许更新原面板。
function mountRemoteRules(panel, flow) {
  const host = panel.querySelector('[data-rule-content]');
  if (!host || host.dataset.mounted) return;
  host.dataset.mounted = 'true';
  let model, waiting = false;
  const alive = () => host.isConnected && panel.contains(host);
  function button(parent, label, run, disabled = false) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; b.disabled = disabled;
    b.onclick = run; parent.append(b);
  }
  async function show(request, dialog) {
    if (waiting) return;
    waiting = true;
    host.inert = true;
    if (dialog) dialog.inert = true;
    try {
      const result = await request();
      if (!alive()) return;
      if (dialog && result.phase !== 'ready') {
        dialog.querySelector('[role=status]').textContent = result.message || '操作进行中，请稍后重新读取。';
        dialog.querySelector('[type=submit]').disabled = !result.writable;
        if (!result.writable) paint(result);
        return;
      }
      dialog?.close();
      paint(result);
    } finally {
      waiting = false; host.inert = false;
      if (dialog) dialog.inert = false;
    }
  }
  function edit(row) {
    const d = document.createElement('dialog'); d.className='sm-cite rule-edit';
    d.innerHTML='<form><div class="sm-cite-head"><strong></strong></div><input aria-label="文件名" placeholder="名称.md" required><input type="file" aria-label="从文件导入" accept=".md"><textarea required aria-label="人格指令"></textarea><p role="status"></p><button type="submit" class="pref-save">保存到记忆体</button></form>';
    const [name,file] = d.querySelectorAll('input'), text = d.querySelector('textarea');
    d.querySelector('strong').textContent = row ? '编辑规则' : '新建或导入 Markdown';
    if(flow.simulated)d.querySelector('[type=submit]').textContent='保存到模拟库';
    name.value = row?.id || ''; name.readOnly = !!row; file.hidden = !!row;
    text.value = row?.text || '';
    button(d.querySelector('.sm-cite-head'),'取消',()=>d.close());
    file.onchange = async () => {
      const f = file.files[0]; if (!f) return;
      try { const value = await f.text(); if (file.files[0]===f) {name.value=f.name;text.value=value;} }
      catch { d.querySelector('[role=status]').textContent='无法读取该文件。'; }
    };
    const revision=model.revision;
    d.querySelector('form').onsubmit = e => {
      e.preventDefault();
      show(()=>flow.submit({action:row?'update':'import',name:name.value,content:text.value,revision}),d);
    };
    d.oncancel=e=>{if(waiting)e.preventDefault();};
    d.onclose=()=>d.remove();panel.append(d);d.showModal();
  }
  function paint(result) {
    model=result;
    const note=document.createElement('p');note.className='sm-hint';note.role='status';
    note.textContent=result.message || (result.phase==='busy'?'正在保存，请稍后重新读取。':'启用的规则将在下次注入时使用，不改变当前线程。');
    const actions=document.createElement('div');actions.className='imp197-actions';
    host.replaceChildren(note,actions);
    if(flow.simulated){
      const hint=document.createElement('p');hint.className='sm-hint';
      hint.textContent='快照模拟 · 更改只保存在此浏览器，不修改原始快照或正式库。';
      host.prepend(hint);
    }
    button(actions,'重新读取',()=>show(()=>flow.refresh()));
    button(actions,'新建或导入',()=>edit(),!result.writable);
    for(const row of result.rows){
      const box=document.createElement('div');box.className='rule206 sm-sheet';box.dataset.ruleName=row.id;
      box.innerHTML='<details><summary></summary><div class="sm-body"></div></details><div class="rule-tools"></div>';
      box.querySelector('summary').textContent=row.title+(row.enabled?' · 已启用':' · 已停用');
      box.querySelector('.sm-body').textContent=row.redacted?'正文未包含在快照中。':row.text;
      const tools=box.querySelector('.rule-tools');
      const send=(action,confirmed)=>show(()=>flow.submit({action,confirmed,name:row.id,revision:result.revision}));
      button(tools,'编辑',()=>edit(row),!result.writable||row.redacted);
      button(tools,row.enabled?'停用':'启用',()=>send(row.enabled?'disable':'enable'),!result.writable);
      button(tools,'删除',()=>{if(confirm(`确认从${flow.simulated?'模拟库':'记忆体'}删除「${row.title}」？`))send('delete',true);},!result.writable||row.redacted);
      host.append(box);
    }
  }
  show(()=>flow.refresh());
}
