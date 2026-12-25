const path=require('node:path');
const {spawn}=require('node:child_process');
module.exports=function browser(home){
  const child=spawn('google-chrome',['--headless=new','--disable-gpu','--no-first-run','--remote-debugging-pipe','--user-data-dir='+path.join(home,'chrome'),'about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe']});
  let buffer='',id=0,sessionId;
  const pending=new Map();child.stdio[4].setEncoding('utf8');
  child.stdio[4].on('data',part=>{buffer+=part;let end;
    while((end=buffer.indexOf('\0'))!==-1){const msg=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);if(msg.id){pending.get(msg.id)?.(msg);pending.delete(msg.id)}}
  });
  const send=(method,params={})=>new Promise((resolve,reject)=>{
    pending.set(++id,m=>m.error?reject(Error(m.error.message)):resolve(m.result));
    child.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
  });
  return {child,send,async open(url){
    const {targetId}=await send('Target.createTarget',{url:'about:blank'});
    sessionId=(await send('Target.attachToTarget',{targetId,flatten:true})).sessionId;
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,mobile:true,deviceScaleFactor:1});
    await send('Page.navigate',{url});
  },async eval(expression){const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}};
}
