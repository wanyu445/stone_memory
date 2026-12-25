// 浏览器可能在登录或切换页面前就发出安装事件。
const StoneInstall=(()=>{
 let promptEvent,installed=false;
 const change=()=>window.dispatchEvent(new Event('stone-install-change'));
 window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();promptEvent=event;change()});
 window.addEventListener('appinstalled',()=>{installed=true;promptEvent=null;change()});
 function mount(host,signal){
   function render(){
     const standalone=installed||navigator.standalone||matchMedia('(display-mode: standalone)').matches;
     const action=document.createElement('button');action.type='button';action.className='pref-field';
     const text=document.createElement('p');text.className='access-hint';
     host.replaceChildren();
     if(standalone)text.textContent='已在此设备安装。';
     else if(window.top!==window.self){
       const link=document.createElement('a');link.href=new URL('./',document.baseURI).href;link.target='_blank';link.rel='noopener noreferrer';link.className='pref-field';link.textContent='在新标签页打开安装入口';host.append(link);
       text.textContent='请在独立标签页安装，预览框内可能不显示安装选项。';
     }else if(promptEvent){
       action.textContent='安装磐石记忆';host.append(action);
       action.onclick=async()=>{
         const event=promptEvent;if(!event)return;
         promptEvent=null;action.disabled=true;
         try{await event.prompt();await event.userChoice}catch{}finally{change()}
       };
     }else text.textContent='在 Chrome 或 Edge 菜单中选择「安装应用」或「创建快捷方式」。在 iPhone、iPad 上，用 Safari 打开，点「分享」→「添加到主屏幕」。';
     if(text.textContent)host.append(text);
   }
   window.addEventListener('stone-install-change',render,{signal});render();
 }
 return {mount};
})();
// 安装能力只在本机 HTTPS（或 localhost）直接打开时注册；预览代理路径不接管。
if('serviceWorker' in navigator && window.isSecureContext && window.top===window.self){
 const base=new URL('./',document.baseURI);
 if(!base.pathname.startsWith('/preview/')){
  const register=()=>navigator.serviceWorker.register(new URL('sw.js',base),{scope:base.pathname}).catch(()=>{});
  if(document.readyState==='complete')register();else window.addEventListener('load',register,{once:true});
 }
}
