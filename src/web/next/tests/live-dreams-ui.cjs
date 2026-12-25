// 不依赖构建产物、运行中的服务或个人快照。DREAM_UI=1 node --test tests/live-dreams-ui.cjs
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const source=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
test('320 像素正式梦页：取消、拒绝保留、核对、手动受理及查档',{skip:process.env.DREAM_UI!=='1'},()=>{
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'sm-dream-ui-'));
  const script=source('strata/dreams.js').replace(/^\/\/ @include (.*)$/gm,(_,name)=>source(name));
  const html=`<!DOCTYPE html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;width:320px}button{border:none;background:none}${source('strata.css')}${source('dreams.css')}</style>
    <main id="strata-root"><div class="dream-host"></div></main><output></output><script>
    const routeSignal=new AbortController().signal,memory={id:'A'},data={dreams:[],events:[]},bookPrefs=()=>{},cover=()=>'<span class="lib-cover"></span>',esc=String,shell=()=>({toast(){}}),MemoryAPI={invalidate(){}};
    const day='2026-01-02',prefs={threadId:'A',nsfwEnabled:false,oneShot:null,excludedTypes:[],multipliers:{beautiful:1,nightmare:1,erotic:1,beautiful_erotic:1,nightmare_erotic:1}};
    let rule='内置',writes=0,reject=true,job=null;
    const archive={entries:[],eligibleDates:[day],enabled:false,coverage:{threadId:'A'}};
    window.MemoryHTTPRoutes={async dream(id,path,o={}){
      if(path==='dreams')return {...archive,job};
      if(path==='dreams/preferences')return prefs;
      if(path==='dreams/policy-preview')return {valid:true,nsfwEnabled:false,final:{beautiful:.8,nightmare:.2}};
      if(path.startsWith('dreams/prompt')){
        if(o.method){writes++;if(reject)throw Object.assign(Error(),{status:422});rule=JSON.parse(o.body).content}
        return {threadId:id,type:o.body?JSON.parse(o.body).type:path.split('=')[1],custom:rule!=='内置',content:rule};
      }
      if(path==='dreams/generate'){writes++;return {success:true,job:job={threadId:id,date:day,status:'running'}}}
      throw Error(path);
    }};
    ${script}
    const q=s=>document.querySelector(s),click=key=>q('[data-d206='+key+']').click(),flush=()=>new Promise(r=>setTimeout(r,20));
    const check=(ok,label)=>{if(!ok)throw Error(label)};
    (async()=>{
      mountDreams(q('.dream-host'));await flush();click('settings');await flush();
      check(q('textarea').value==='内置','读取');check(q('[data-d206-auto]').disabled,'独立开关缺失');click('back');check(!writes,'取消');
      click('settings');await flush();const area=q('textarea');area.closest('details').open=true;area.value='修改';area.dispatchEvent(new Event('input',{bubbles:true}));
      click('save');await flush();check(area.value==='修改'&&writes===1,'保留');check(q('.d206').scrollWidth<=320,'溢出');
      reject=false;click('save');await flush();check(rule==='修改'&&!!q('.d206-results'),'核对');
      click('generate');click('generate');await flush();check(writes===3&&q('[data-d206-status]').dataset.phase==='accepted','受理');
      job.status='completed';archive.entries=[{date:day,title:'潮声',dreamType:'beautiful'}];archive.latest={...archive.entries[0],body:'合成正文',threadId:'A'};
      click('query');await flush();check(q('.d206-text').textContent==='合成正文','终态');q('output').textContent='PASS';
    })().catch(e=>q('output').textContent=e.stack);
    </script>`;
  try{
    const page=path.join(profile,'fixture.html');fs.writeFileSync(page,html);
    const output=execFileSync('google-chrome',['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking','--user-data-dir='+profile,'--window-size=320,900','--virtual-time-budget=1500','--dump-dom','file://'+page],{encoding:'utf8',timeout:15000,stdio:['ignore','pipe','pipe']});
    assert.equal(output.match(/<output>([^<]*)<\/output>/)?.[1],'PASS');
  }finally{
    if(path.dirname(profile)===os.tmpdir()&&path.basename(profile).startsWith('sm-dream-ui-')&&fs.realpathSync(profile)===profile)fs.rmSync(profile,{recursive:true,force:true});
  }
});
