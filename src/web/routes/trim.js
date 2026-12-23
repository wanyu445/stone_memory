'use strict';
const {createHmac,randomBytes} = require('node:crypto');
const {json,readJson} = require('../http-io');
const {paginate} = require('../view-models');
const {writePrivateBatch,runStmemAsync} = require('../cli-client');
const {rebuildRequestCliArgs} = require('../../services/rebuild-request');
const {parseRebuildDryRun} = require('../../services/rebuild-dry-run');
const {inspect,snapshot,selected} = require('../../services/trim-plan');
const {queuedFor} = require('../../services/window-actions');
const {NOT_HANDLED} = require('../route-result');

// Only a completed dry-run may issue an apply token. No durable preview state.
const secret = randomBytes(32);
const sign = value=>createHmac('sha256',secret).update(value).digest('hex');
const errors = {
  TRIM_INPUT:[422,'请明确选择绑定窗口并检查裁剪参数'],
  TRIM_SELECTION:[422,'请仅选择当前预览中的对话或工具组'],
  TRIM_TARGET:[403,'窗口不存在、已停用或只读'],
  TRIM_HOST:[409,'受管窗口不支持永久裁剪'],
  TRIM_SOURCE:[409,'无法读取目标窗口，请先检查绑定和线程完整性'],
  TRIM_STALE:[409,'缺少确认或预览已过期，请重新读取并试算'],
  WINDOW_BUSY:[409,'已有待执行或待替换的重建'],
};
async function handleTrim(req,res,url) {
  const match = /^\/api\/(?:libraries|memories)\/([^/]+)\/trim$/.exec(url.pathname);
  if (!match) return NOT_HANDLED;
  res.setHeader('Cache-Control','no-store');
  function reject(code) {
    const [status,error] = errors[code];
    return json(res,status,{error,code});
  }
  let memoryId,input,batch,dispatched=false;
  const query = url.searchParams;
  try {
    memoryId = decodeURIComponent(match[1]);
    if (req.method==='GET') {
      if ([...query.keys()].some(k=>!['binding','windowDays','toolPairs','page','toolPage'].includes(k) || query.getAll(k).length!==1)) return reject('TRIM_INPUT');
      input = {bindingId:query.get('binding'),windowDays:Number(query.get('windowDays')??1),toolPairs:Number(query.get('toolPairs')??15)};
    } else if (req.method==='POST') {
      input = await readJson(req);
      if (url.search || !['preview','apply'].includes(input?.action) || Object.keys(input).some(k=>
        !['action','bindingId','windowDays','toolPairs','excludedMessages','excludedTools','fingerprint','confirm'].includes(k))) return reject('TRIM_INPUT');
    } else return json(res,405,{error:'不支持此操作'});
    if (typeof input.bindingId!=='string' || !input.bindingId || input.bindingId.startsWith('-')) return reject('TRIM_INPUT');
  } catch { return reject('TRIM_INPUT'); }
  try {
    const {base,view,request,binding} = inspect(memoryId,input);
    const unchanged = ()=>snapshot(memoryId,input).base===base;
    if (req.method==='GET') {
      if (!unchanged()) return reject('TRIM_STALE');
      return json(res,200,{...view,fingerprint:base,items:paginate(view.items,query.get('page')),tools:paginate(view.tools,query.get('toolPage'))});
    }
    const apply = input.action==='apply';
    const trimFingerprint = selected(base,request);
    if (apply ? input.confirm!==true || input.fingerprint!==sign(trimFingerprint) : input.fingerprint!==base) return reject('TRIM_STALE');
    batch = writePrivateBatch({...request.trim,trimFingerprint});
    const args = ['rebuild','--memory',memoryId,...rebuildRequestCliArgs(request),'--plan',batch.file];
    const run = (...flags)=>runStmemAsync([...args,...flags],{maxOutput:32*1024*1024});
    const output = await run();
    const {raw,watermarkFeelingId,...stats} = parseRebuildDryRun(output,binding.provider);
    if (!output.includes('====== DRY RUN ======') || stats.estimatedOutputBytes==null) return reject('TRIM_SOURCE');
    if (!unchanged()) return reject('TRIM_STALE');
    const target = {memoryId,bindingId:binding.id,runtime:binding.provider};
    if (!apply) return json(res,200,{...target,stats,fingerprint:sign(trimFingerprint)});
    const queued = binding.provider==='claude';
    dispatched=true;
    const result = await run(queued?'--queue':'--apply');
    if (queued) {
      const receipt = JSON.parse(result);
      if (!receipt.queued || !queuedFor(memoryId).some(row=>row.bindingId===binding.id && row.requestId===receipt.requestId && row.trimFingerprint===trimFingerprint)) throw Error();
      return json(res,200,{...target,status:'queued',success:true,queued,requestId:receipt.requestId,backupVerified:null});
    }
    const {trimmed,backupVerified,integrity} = JSON.parse(result.split('\n').at(-1));
    if (!backupVerified || !integrity?.healthy || !trimmed) throw Error();
    return json(res,200,{...target,success:true,queued,trimmed,backupVerified,integrity,status:'restart_required',message:'请立即完整重启 Codex/app-server，重启前不要继续对话。'});
  } catch (error) {
    if (dispatched) return json(res,200,{status:'unknown',success:false,backupVerified:null,message:'未能核实裁剪结果，可能已写入，请停止对话并检查备份，勿重复执行。'});
    if (error.code==='STRATEGY_INPUT') return reject('TRIM_INPUT');
    return reject(Object.hasOwn(errors,error.code)?error.code:'TRIM_SOURCE');
  } finally { batch?.cleanup(); }
}
module.exports = {handleTrim};
