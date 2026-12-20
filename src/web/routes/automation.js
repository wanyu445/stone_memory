'use strict';
const {overview,allowed}=require('../../services/automation');
module.exports=async function automation(req,res,encoded,{json,readJson,runStmemAsync}) {
  const reject=(status,code)=>json(res,status,{code,error:'无法完成自动化操作，请刷新核对。'});
  try {
    const id=encoded===undefined ? undefined : decodeURIComponent(encoded);
    if (req.method==='GET') return json(res,200,overview(id));
    if (req.method!=='POST'||!id) return reject(405,'AUTOMATION_METHOD');
    const body=await readJson(req).catch(()=>null);
    if (!body || Object.keys(body).length!==2 || !allowed.includes(body.module) || typeof body.enabled!=='boolean') return reject(400,'AUTOMATION_INPUT');
    if (overview(id).readOnly) return reject(409,'AUTOMATION_READ_ONLY');
    const receipt=JSON.parse(await runStmemAsync(['watcher','set','--memory',id,`--${body.module}`,body.enabled?'on':'off','--auto-worker','--apply']));
    if (receipt.applied!==true || receipt.memoryId!==id) return reject(502,'AUTOMATION_UNCONFIRMED');
    const result={applied:true,memoryId:id};
    try {
      const service=JSON.parse(await runStmemAsync(['watcher','service','ensure','--apply']));
      if (typeof service.supervisorStarted==='boolean') result.supervisorStarted=service.supervisorStarted;
      else result.startFailed=true;
    } catch { result.startFailed=true; }
    return json(res,200,result);
  } catch (error) {
    if (error.code==='AUTOMATION_UNKNOWN') return reject(404,'AUTOMATION_UNKNOWN');
    if (error instanceof URIError) return reject(400,'AUTOMATION_INPUT');
    return reject(502,'AUTOMATION_UNCONFIRMED');
  }
};
