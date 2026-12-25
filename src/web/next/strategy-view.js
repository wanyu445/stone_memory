// 页面只记目标和用途；正式参数始终从当前记忆体读取。
const injectionTargets=new Map();
function mountStrategy(el,m,block,signal,k,back,ports){
 const context=k==='context',tabs=k==='injection';
 const target=injectionTargets.get(m.id)||{};injectionTargets.set(m.id,target);
 const root=document.createElement('section');root.className='inj-page';
 if(tabs){
  el.replaceChildren(root);
  root.innerHTML='<header><button aria-label="返回" data-back>‹</button><h2>记忆注入</h2></header><div class="inj-tabs"><button data-kind="pack">记忆包</button><button data-kind="thread">绑定线程</button><button data-kind="gateway">聊天网关</button></div>';
  root.querySelector('[data-back]').onclick=back;explain(el,k);
 }else{el.append(root);if(context)explain(el,k)}
 const panel=document.createElement('div');root.append(panel);
 let life;
 signal.addEventListener('abort',()=>life?.abort(),{once:true});
 function open(kind){
  life?.abort();life=new AbortController();const body=document.createElement('div');panel.replaceChildren(body);
  root.querySelectorAll('[data-kind]').forEach(n=>n.setAttribute('aria-pressed',String(kind===n.dataset.kind)));
  if(kind==='gateway'&&!tabs){
   const connection=document.createElement('div'),injection=document.createElement('div');body.append(connection,injection);
   if(ports.gatewayConsole)mountGatewayConsole(connection,m,ports.gatewayConsole,life.signal);
   else connection.textContent='当前服务未提供网关连接与回流管理。';
   mountDelivery(injection,m,kind,ports.delivery,life.signal,{showManager:false});
  }else if(kind==='pack'||kind==='gateway')mountDelivery(body,m,kind,ports.delivery,life.signal);
  else mountBinding(body,m,block,life.signal,k,target,ports);
 }
 root.querySelectorAll('[data-kind]').forEach(n=>n.onclick=()=>{target.kind=n.dataset.kind;open(target.kind)});
 open(tabs?target.kind||'pack':k==='gateway'?'gateway':'thread');
}
function mountBinding(root,m,block,signal,k,target,ports){
 const flow=injectionStrategy(m.id,ports.strategy,signal),context=k==='context',trim=k==='trim';
 const q=s=>root.querySelector(s),time=t=>t?new Date(t).toLocaleString('zh-CN',{hour12:false}):'暂无记录';
 const number=n=>Number.isFinite(n)?n.toLocaleString():'—';
 let bindingId=null,selection;
 function select(data){
  const list=data.bindings;
  const picker=`<label class="pref-field"><span>目标窗口</span><select data-target>${context||trim?'<option value="">请选择窗口</option>':'<option value="">记忆体默认策略</option>'}${list.map(b=>`<option value="${esc(b.bindingId)}" ${bindingId===b.bindingId?'selected':''}>${esc(b.provider+' · '+b.bindingId.slice(-8)+(b.bindingId===data.primaryBindingId?' · 主':''))}</option>`).join('')}</select></label>`;
  root.innerHTML=block('目标窗口',picker+(!list.length?row('接入与绑定','尚无窗口','workshop/access'):''))+'<div data-body></div><p role="status" aria-live="polite"></p>';
  q('[data-target]').onchange=e=>{target.binding=e.target.value||null;load(target.binding)};
 }
 async function load(id){
  root.inert=true;root.innerHTML='<p>正在读取窗口…</p>';
  try{
   let data=await flow.read(id||null);
   if(id===undefined&&(context||trim)&&data.primaryBindingId)data=await flow.read(data.primaryBindingId);
   if(signal.aborted)return;
   bindingId=data.bindingId;selection=data.bindings.find(b=>b.bindingId===bindingId);select(data);
   if(context)contextBody(data);
   else if(trim){if(selection?.enabled&&['queue','apply'].includes(selection.mode))mountPermanentTrim(q('[data-body]'),m,selection,ports.trim,signal);else q('[data-body]').textContent='请选择已启用的 Claude 或 Codex 窗口。'}
   else threadBody(data);
  }catch{if(!signal.aborted){root.innerHTML='<p>无法核实目标窗口或策略。</p><button>重新读取窗口列表</button>';root.querySelector('button').onclick=()=>{target.binding=null;load(null)}}}
  finally{root.inert=false}
 }
 function jump(sub){target.binding=bindingId;target.kind='thread';navigate('workshop',sub)}
 function contextBody(data){
  if(!selection)return;
  const {usage:u,lastCompleted:l,dshThreshold:d}=data,p=selection.effective;
  const field=(key,value)=>`<div class="pref-field"><span>${esc(key)}</span><small>${esc(value)}</small></div>`;
  q('[data-body]').innerHTML=block('当前上下文',field('已使用',u?number(u.inputTokens)+' tokens':'暂无上报')+field('窗口容量',u?.contextWindow?number(u.contextWindow)+' tokens':'未知')+field('占用比例',u?.percent!=null?u.percent+'%':'—')+field('更新时间',time(u?.updatedAt||u?.observedAt)),data.suggestion)+
   (d?block('DSH 自动重建',`<label class="pref-field"><span>达到阈值时重建</span><input type="checkbox" role="switch" data-enable ${d.thresholdRebuildEnabled?'checked':''}></label><label class="pref-field"><span>阈值 · tokens</span><input type="number" min="1000" max="100000000" required data-threshold value="${Number(d.thresholdTokens)}"></label><button class="pref-field" data-save-limit>保存阈值</button>`,'同一记忆体的 DSH 窗口共享。需宿主安装支持阈值的重建插件才会触发。'):'')+
   block('上次重建',l?field('完成时间',time(l.completedAt))+field('近期原话 / 常驻原文',number(l.recentMessages)+' / '+number(l.retainedMessages))+field('经历 / 规则',number(l.injectedFeelings)+' / '+number(l.injectedRules))+field('原文件 → 重建后',number(l.originalBytes)+' → '+number(l.contextBytes)+' 字节'):field('成功记录','暂无'))+
   block('窗口维护',`<button class="pref-field" data-adjust>调整注入策略　›</button>`+(['apply','queue'].includes(selection.mode)?'<button class="pref-field" data-rebuild>预览并重建　›</button>':'')+row('检查与修复','','workshop/repair'),`${selection.override?'窗口独立策略':'继承默认策略'} · ${p.windowDays} 个活跃日 · ${p.toolPairs} 组工具`);
  q('[data-adjust]').onclick=()=>jump('injection');if(q('[data-rebuild]'))q('[data-rebuild]').onclick=()=>jump('rebuild');
  if(d)q('[data-save-limit]').onclick=()=>{const n=q('[data-threshold]');if(n.reportValidity())act('threshold',{thresholdRebuildEnabled:q('[data-enable]').checked,thresholdTokens:n.valueAsNumber})};
 }
 function threadBody(data){
  const p=selection?.effective||data.defaults,canRun=selection?.enabled&&['apply','queue'].includes(selection.mode);
  q('[data-body]').innerHTML=(selection?`<p>${selection.override?'此窗口单独设置':'继承记忆体默认策略'} · ${esc(data.suggestion)}</p>`:'<p>默认策略适用于未单独设置的窗口。选择具体窗口后可预览。</p>')+
   injectionRange(p)+`<h3>近期原话</h3><div class="inj-group"><label>保留活跃日<input name="windowDays" type="number" required min="1" max="3650" value="${p.windowDays}"></label><label>保留工具组<input name="toolPairs" type="number" min="0" max="10000" required value="${p.toolPairs}"></label><label class="pref-field"><span>水位线模式</span><input name="watermark" type="checkbox" role="switch" ${p.watermark?'checked':''}></label></div>
   <p>经历上限 0 表示不限。活跃日跳过空白日期，原文锚点沿用经历里的常驻设置。保存不执行重建。</p>
   <div class="inj-actions">${selection?.override?'<button data-inherit>恢复继承</button>':''}<button data-save data-save-policy>${selection?'保存窗口策略':'保存默认策略'}</button></div>
   ${canRun?'<h3>预览与操作</h3><div class="inj-group"><button data-format data-plan>预览重建内容<span>›</span></button><button data-format data-trim>永久裁剪…<span>›</span></button></div>':''}<div data-plan-result></div>`;
  const panel=q('[data-body]');
  panel.oninput=()=>{flow.invalidate();q('output').textContent=Number(q('[name=minImportance]').value)||'不限';q('[data-plan-result]').replaceChildren();q('[role=status]').textContent='尚未保存'};
  if(data.readOnly){panel.querySelectorAll('button,input').forEach(n=>n.disabled=true);return}
  const collect=action=>{const values={};for(const n of panel.querySelectorAll('input')){if(!n.reportValidity())return;values[n.name]=n.type==='checkbox'?n.checked:Number(n.value)}act(action,values)};
  q('[data-save]').onclick=()=>collect('save');
  if(q('[data-inherit]'))q('[data-inherit]').onclick=()=>{if(confirm('清除此窗口的独立策略，恢复继承？'))act('save',null)};
  if(canRun){q('[data-plan]').onclick=()=>collect('preview');q('[data-trim]').onclick=()=>jump('trim')}
 }
 function showPlan(result,p){
  const {stats:s,originals:o}=result;
  const box=q('[data-plan-result]');
  box.innerHTML='<h3>预计重建后</h3>'+overview(number(s.estimatedOutputBytes),'字节',[['人格与规则',s.injectedRules],['记忆经历',s.memoryFeelings],['工具组',s.toolPairs]])+
   `<h3>将保留的原话 · ${number(o?.total)} 条</h3><p>${esc(o?.activeDates?.join('、')||'')}</p><div class="inj-group"><pre tabindex="0"></pre></div>`+
   (o?.total>o.pageSize?`<div class="inj-actions"><button data-prev ${o.page<=1?'disabled':''}>上一页</button>${o.page} / ${Math.ceil(o.total/o.pageSize)}<button data-next ${o.page*o.pageSize>=o.total?'disabled':''}>下一页</button></div>`:'')+
   `<div class="inj-actions"><button data-save data-execute>${result.mode==='queue'?'加入重建队列…':'执行重建…'}</button></div>`;
  box.querySelector('pre').textContent=o?.items.map(x=>`${x.source==='retain'?'常驻':'近期'} · ${x.role==='user'?'用户':'助手'} · ${x.timestamp}\n${x.text}${x.truncated?'…（已截断）':''}`).join('\n\n')||'无原话';
  if(q('[data-prev]')){q('[data-prev]').onclick=()=>act('preview',p,o.page-1);q('[data-next]').onclick=()=>act('preview',p,o.page+1)}
  q('[data-execute]').onclick=()=>{if(confirm(`${m.label} · ${selection.provider} · ${bindingId}\n`+(result.mode==='queue'?'加入 Claude 安全队列？尚不会立即生效。':'确认应用重建？完成后须立即完整重启 Codex。')))act('execute',p)};
 }
 async function act(action,p,page){
  root.inert=true;const note=t=>{q('[role=status]').textContent=t};note('正在核对…');
  q('[data-plan-result]')?.replaceChildren();
  try{
   const result=await flow.act(action,bindingId,p,page);if(signal.aborted)return;
   if(action==='preview'){showPlan(result,p);note('只读预览，尚未重建')}
   else if(action==='execute')note(({queued:'已排队，尚未生效',restart_required:'已应用，请立即完整重启 Codex',check_failed:'写后检查失败，请核对备份，勿重复执行',pending_replace:'等待替换，请勿重复执行'})[result.status]||'结果未知，请核实，不要重复执行');
   else{selection=result.bindings.find(b=>b.bindingId===bindingId);if(context)contextBody(result);else threadBody(result);note(context?'已保存阈值设置':'已保存策略，尚未重建')}
  }catch(e){if(!signal.aborted)note(action==='preview'||e.unsubmitted?'未执行，请核对目标或重新读取。':'结果未核实，请刷新核对，勿重复提交。')}
  finally{root.inert=false}
 }
 load(target.binding);
}
