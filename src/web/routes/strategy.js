'use strict';
const {json,readJson} = require('../http-io');
const {writePrivateBatch,runStmemAsync} = require('../cli-client');
const errors = {
  STRATEGY_INPUT:[422,'请检查目标和策略参数'],
  STRATEGY_TARGET:[404,'记忆体或窗口不存在'],
  STRATEGY_READ_ONLY:[403,'当前布局或窗口只读'],
  STRATEGY_HOST:[409,'受管窗口请从目标宿主会话执行 /rebuild'],
  STRATEGY_STALE:[409,'确认缺失或计划已变化，请重新读取并试算'],
  STRATEGY_PREVIEW:[409,'无法完成试算，请核对目标窗口及其完整性'],
  WINDOW_BUSY:[409,'已有待执行或待替换的重建，请先核对'],
  WINDOW_SOURCE:[409,'目标来源不可用，请在本机检查绑定'],
  STRATEGY_FAILED:[502,'未能核实结果，请重新读取，勿重复提交'],
};
async function handleStrategy(req,res,url) {
  res.setHeader('Cache-Control','no-store');
  function reject(code) {
    const [status,error]=errors[code];
    return json(res,status,{code,error});
  }
  const match = /^\/api\/(?:libraries|memories)\/([^/]+)\/strategy$/.exec(url.pathname);
  if (!match) return reject('STRATEGY_TARGET');
  let memoryId,input,batch;
  try {
    memoryId=decodeURIComponent(match[1]);
    if (!/^[\w][\w.:-]*$/.test(memoryId)) return reject('STRATEGY_INPUT');
    if (req.method==='GET') {
      if ([...url.searchParams.keys()].some(k=>k!=='bindingId') || url.searchParams.getAll('bindingId').length>1) return reject('STRATEGY_INPUT');
      input={action:'read',bindingId:url.searchParams.get('bindingId')};
    } else if (req.method==='POST') {
      input=await readJson(req);
      if (!['save','preview','execute'].includes(input?.action) || url.search) return reject('STRATEGY_INPUT');
    } else return json(res,405,{code:'STRATEGY_INPUT',error:'不支持此操作'});
  } catch { return reject('STRATEGY_INPUT'); }
  try {
    const args=['strategy','--memory',memoryId];
    batch=writePrivateBatch(input);
    args.push('--batch-file',batch.file);
    if (input.action==='save'||input.action==='execute') args.push('--apply');
    const result=JSON.parse(await runStmemAsync(args,{maxOutput:4*1024*1024}));
    if (result.memoryId!==memoryId || result.bindingId!==input.bindingId) return reject('STRATEGY_FAILED');
    return json(res,200,result);
  } catch (error) {
    const code=/Error: ((?:STRATEGY|WINDOW)_[A-Z_]+)$/.exec(error.message)?.[1];
    return reject(Object.hasOwn(errors,code)?code:'STRATEGY_FAILED');
  } finally {batch?.cleanup()}
}
module.exports={handleStrategy};
