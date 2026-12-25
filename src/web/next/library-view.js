function libraryRow(x,currentId){
 const pending=x.configured===false;
 const status=pending?'待配置':x.local?'本机草稿':x.configured?'可浏览':'';
 const action=pending?'data-configure-library':'data-select-memory';
 const info=[x.id===currentId?'当前':'',status].filter(Boolean).join(' · ');
 return `<button class="pref-field pref-memory" aria-current="${x.id===currentId}" ${action}="${esc(x.id)}">${avatar(x,36)}<span>${esc(x.label)}</span><small>${info}${pending?' · 继续配置':''}</small></button>`;
}
let libraryDialogVersion=0;
async function libraryDialog(action,target){
 const generation=++libraryDialogVersion;
 const flow=entry.library(target),version=viewVersion;
 const dialog=document.createElement('dialog');dialog.className='shell-dialog library-dialog';
 const remove=action==='remove',configure=action==='configure';
 let blocked,impact;
 if(remove){
   try{({reason:blocked,impact}=await flow.preview())}
   catch(error){blocked='无法预览删除影响：'+error.message}
   if(version!==viewVersion||generation!==libraryDialogVersion)return;
 }
 const field=(title,key,value='')=>`<label class="shell-field">${title}<input required autocomplete="off" name="${key}" value="${esc(value)}"></label>`;
 const fields=remove?blocked?'':field('输入完整库名确认','confirmation'):
   field('名称','label',target?.label)+(configure?field('AI 称呼','ai',target.aiName)+field('你的称呼','user',target.userName)+
   `<label class="shell-field">场景<select name="scenario" required><option value="">请选择</option>${Object.entries(scenarios).map(([key,name])=>`<option value="${key}">${name}</option>`).join('')}</select></label>`:'');
 const note=remove?blocked||`将删除「${target.label}」的 ${impact.messages} 条对话、${impact.feelings} 条摘要、${impact.features} 条特征、${impact.notes} 篇笔记、${impact.files} 个库内文件和 ${impact.moduleDataFiles} 个插件文件，并移除 ${impact.bindings} 个绑定和本机引用。外部会话不删除。服务器保留备份，恢复需手动操作。`:
   configure?'保存到当前草稿，不绑定线程。':'先在正式服务创建空草稿，稍后可补充称呼和场景，无需绑定线程。';
 dialog.innerHTML=`<form><h2>${remove?'删除记忆体':configure?'继续配置':'新建记忆体'}</h2>
 <p class="shell-note" >${esc(note)}</p><div class="shell-fields">${fields}</div>
 <p role="status" class="shell-note"></p><div class="shell-dialog-actions">
 ${configure?'<button type="button" class="shell-action" data-remove>删除</button>':''}
 <button type="button" class="shell-action" data-close-dialog>${blocked?'知道了':'取消'}</button>
 ${blocked?'':`<button class="shell-save">${remove?'确认删除':configure?'保存':'创建草稿'}</button>`}</div></form>`;
 document.body.append(dialog);
 const form=dialog.querySelector('form'),save=form.querySelector('.shell-save'),status=form.querySelector('[role=status]');
 let busy=false;
 dialog.oncancel=e=>{if(busy)e.preventDefault()};
 dialog.onclose=()=>dialog.remove();
 form.querySelector('[data-remove]')?.addEventListener('click',()=>{dialog.close();libraryDialog('remove',target)});
 form.onsubmit=async e=>{
   e.preventDefault();if(blocked||busy)return;
   const fields=Object.fromEntries(new FormData(form));
   busy=true;status.textContent='正在处理…';
   for(const control of form.elements)control.disabled=true;
   try{
     const result=await flow.submit(action,fields);
     if(result.retry){
       status.textContent=result.message;save.textContent='刷新清单';
       form.querySelector('.shell-fields').replaceChildren();
       form.querySelector('[data-remove]')?.remove();
       form.querySelector('[data-close-dialog]').textContent='关闭';return;
     }
     dialog.close();acceptCatalog(result,version);
   }catch(error){status.textContent=error.message}
   finally{busy=false;for(const control of form.elements)control.disabled=false}
 };
 dialog.showModal();
}
