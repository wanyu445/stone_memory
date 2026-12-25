function mountWebAccess(el,signal){
 const local=el.querySelector('[data-current-entry]');
 local.textContent=new URL('./',document.baseURI).href;
 StoneInstall.mount(el.querySelector('[data-install]'),signal);
 const host=el.querySelector('[data-lan]');
 async function refresh(){
   host.textContent='正在读取访问状态…';
   const result=await entry.access(signal);
   if(signal.aborted||!host.isConnected)return;
   const explanation={
     disabled:'局域网访问未开启。如需开启，在主机终端执行 stmem web lan enable。此命令会重启服务、重置令牌并使旧登录失效，请保存只显示一次的新令牌。',
     insecure:'未确认访问认证已启用，请先在主机检查安全设置，不要共享地址。',
     empty:`已开启，但没有可用的 IPv4 地址。请检查主机网络，确认端口 ${result.port} 可访问。`,
     enabled:'已开启。以下是正式服务地址，不是当前新版预览入口。请在同一可信网络中选择主机对应的地址。',
     unavailable:'快照模式不读取正式服务的局域网状态。',
     failed:'未能读取局域网状态，请检查连接和登录状态。'
   };
   host.innerHTML=`<p class="access-hint">${esc(explanation[result.state])}</p>`+
    (result.addresses||[]).map(url=>`<p class="access-address">${esc(url)}</p>`).join('');
   if(['failed','empty','disabled'].includes(result.state)){
     const retry=document.createElement('button');retry.type='button';retry.className='pref-field';retry.textContent='重新读取';retry.onclick=refresh;host.append(retry);
   }
 }
 refresh();
}
