// @include workflows/gateway-console.js
function mountGatewayConsole(root,m,port,signal){
 const flow=gatewayConsole(m.id,port,signal),q=s=>root.querySelector(s);
 root.classList.add('gw-console');
 let draft='',mode='host';
 const btn=(action,text,disabled=false)=>`<button type="button" data-gw="${action}" ${disabled?'disabled':''}>${text}</button>`;
 function address(row,origin){
  try{const url=new URL(origin);if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return '';return `${url.origin}/adapter-gateway/openai-memory-gateway/${encodeURIComponent(row.id)}/${row.mode==='proxy'?'v1':'memory'}`;}catch{return ''}
 }
 function draw(message=''){
  if(signal.aborted)return;
  const {data,busy,secret,locked}=flow.state(),off=busy||locked;
  const rows=data?.connection.endpoints||[],receipt=data?.delivery.lastDelivery;
  const pending=Number(data?.pendingTotal??data?.delivery.pendingImports),unknown=Number(data?.uncertainCalls);
  const model=data?.models?.models?.find(row=>row.id===data.models.selectedModelId);
  const enabled=rows.filter(row=>row.enabled).length;
  const stamp=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('zh-CN'):'—';
  const received=receipt?`${esc(stamp(receipt.deliveredAt))}<small>${esc(receipt.modelName||'未记录模型')}${receipt.status==='imported'?` · 已录入 ${esc(stamp(receipt.importedAt))}`:' · 等待录入'}</small>`:'暂无记录';
  root.innerHTML=`<section class="gw-block">
   <div class="gw-top"><div class="gw-top-text"><span>当前记忆体</span><strong>${esc(m.label||m.id)}</strong></div>${btn('status','刷新状态',busy)}</div>
   <p class="gw-lead">接入聊天端请使用 Core 直连地址；其他设备需换成设备可达的 Core 地址，不要使用网页预览地址。</p>
   <p class="gw-status" role="status" aria-live="polite">${esc(message)}</p>
   ${secret?`<section class="gw-secret" aria-label="新接入密钥"><div class="gw-section-head"><h3>保存新接入密钥</h3><span>只显示一次</span></div><p>关闭后无法再次查看，请立即复制并填到聊天端配置中。</p><div class="gw-key-row"><input data-gw-key type="password" aria-label="新接入密钥" readonly value="${esc(secret)}" autocomplete="off"><button type="button" class="gw-primary" data-gw="copy-key" ${busy?'disabled':''}>复制密钥</button><button type="button" class="gw-quiet" data-gw="close-key" ${busy?'disabled':''}>关闭</button></div></section>`:''}
  </section>
  <section class="gw-block">
   <div class="gw-section-head"><h3>网关连接</h3>${data?`<span>${rows.length?`${enabled} 个启用 · ${rows.length} 个入口`:'暂无入口'}</span>`:''}</div>
   ${data?(rows.length?rows.map((row,i)=>{const url=address(row,data.coreOrigin);return `<article class="gw-card" data-gw-row="${i}">
    <div class="gw-card-top"><div class="gw-card-title"><h4>${esc(row.label)}</h4><p>${row.mode==='proxy'?`网关选模型 · ${esc(model?.label||'未配置模型')}。客户端使用 sm-claude。`:'聊天端选模型 · 使用宿主记忆协议。'}</p></div><span class="gw-pill ${row.enabled?'on':'off'}">${row.enabled?'已启用':'已停用'}</span></div>
    <div class="gw-address"><span class="gw-label">${row.mode==='proxy'?'API Base URL':'宿主协议地址'}</span><div class="gw-address-row"><input class="gw-url" readonly aria-label="接入地址" value="${esc(url)}" ${url?'':'placeholder="地址不可用"'}><button type="button" class="gw-copy" data-gw="copy" ${!url||off?'disabled':''}>复制</button></div></div>
    <p class="gw-tip">请求头 <code>X-Conversation-Id</code>：为每个聊天窗口设置独立、固定的标识。</p>
    <div class="gw-card-actions">${btn('toggle',row.enabled?'停用':'启用',off)}${btn('rotate','重新生成密钥',off)}</div>
    <div class="gw-confirm" data-gw-confirm></div>
   </article>`;}).join(''):'<div class="gw-empty">还没有连接入口。创建后把地址填到聊天端即可。</div>'):'<div class="gw-empty">尚未获取连接状态。</div>'}
  </section>
  <section class="gw-block">
   <div class="gw-section-head"><h3>对话回流</h3><span>补录只重试保存，不重新生成回复</span></div>
   <div class="gw-flow">
    <div class="gw-flow-main"><span class="gw-label">最近成功发送</span><strong>${received}</strong></div>
    <div class="gw-flow-stats"><div><span>待补录</span><b>${Number.isFinite(pending)?pending:'—'}</b></div><div><span>上游未确认</span><b>${Number.isFinite(unknown)?unknown:'—'}</b></div></div>
    ${data?.delivery.latest?.status==='failed'?'<p class="gw-warning">最近一次请求失败。当前接口未提供可展示的失败详情。</p>':''}
    ${unknown>0?'<p class="gw-warning">上游结果未确认，请先核对供应商记录。</p>':''}
    <div class="gw-flow-actions">${btn('retry','补录待保存对话',off||!(pending>0))}</div>
    <div class="gw-confirm" data-retry-confirm></div>
   </div>
  </section>
  ${data?`<section class="gw-create"><div class="gw-section-head"><h3>新建连接入口</h3><span>创建后生成一次性接入密钥</span></div><form class="gw-form">
   <label class="gw-field"><span>入口名称</span><input name="label" maxlength="80" required value="${esc(draft)}" ${off?'disabled':''}></label>
   <label class="gw-field"><span>模型来源</span><select name="mode" ${off?'disabled':''}><option value="host">聊天端选择</option><option value="proxy" ${mode==='proxy'?'selected':''}>网关选择</option></select></label>
   <div class="gw-form-foot"><span class="gw-tip">入口名称只用于本页区分不同聊天端。</span><button class="gw-primary" ${off?'disabled':''}>创建入口</button></div>
  </form></section>`:''}`;
  const form=q('form');if(form){form.oninput=()=>{draft=form.elements.label.value;mode=form.elements.mode.value};form.onsubmit=e=>{e.preventDefault();run('create',{label:draft,mode})}}
  root.onclick=async e=>{
   const target=e.target.closest('[data-gw]');if(!target||target.disabled)return;
   const action=target.dataset.gw,row=rows[Number(target.closest('[data-gw-row]')?.dataset.gwRow)];
   if(action==='status')return run(action);
   if(action==='close-key'){flow.closeSecret();draw();return}
   if(action==='copy'||action==='copy-key'){
    try{await navigator.clipboard.writeText(action==='copy-key'?secret:address(row,data.coreOrigin));if(!signal.aborted)q('[role=status]').textContent='已复制。'}catch{if(!signal.aborted){q('[role=status]').textContent='无法访问剪贴板，请手动复制。';if(action==='copy-key'){q('[data-gw-key]').type='text';q('[data-gw-key]').select()}}}return;
   }
   if(!['toggle','rotate','retry'].includes(action))return;
   const box=target.closest('[data-gw-row]')?.querySelector('[data-gw-confirm]')||q('[data-retry-confirm]');
   box.textContent=action==='rotate'?'重新生成后旧密钥立即失效。':action==='retry'?'确认补录？不会重新生成回复。':`确认${row.enabled?'停用':'启用'}此入口？`;
   for(const [label,handler] of [['确认',()=>run(action,{endpointId:row?.id,confirmed:true})],['取消',()=>{box.replaceChildren();target.focus()}]]){const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=handler;box.append(b)}box.querySelector('button').focus();
  };
 }
 async function run(action,input){const prior=flow.state().secret,task=flow.act(action,input);draw(action==='status'?'正在读取…':'正在提交…');const text=await task;if(action==='create'&&flow.state().secret&&flow.state().secret!==prior)draft='';draw(text)}
 run('status');
}
