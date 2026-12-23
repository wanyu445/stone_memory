'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {withFileLockSync} = require('../lib/file-lock');
const {rebuildRequestCliArgs} = require('./rebuild-request');
const {parseRebuildDryRun} = require('./rebuild-dry-run');
const {context,project,policyOf,savePolicy,digest,fail} = require('./injection-policy');
const {rebuildScope,verifyRebuild,queuedFor,rebuildMode} = require('./window-actions');

function run(memoryId,args,page) {
  const env = {...process.env,STMEM_STRATEGY_PAGE:page ? String(page) : ''};
  const cwd = path.resolve(__dirname,'../..');
  return spawnSync(process.execPath,[path.join(cwd,'bin/stmem'),'rebuild','--memory',memoryId,...args],
    {cwd,env,encoding:'utf8',maxBuffer:32*1024*1024});
}
function snapshot(ctx,bindingId,policy) {
  if (ctx.layout!=='memory-v1') fail('STRATEGY_READ_ONLY');
  const binding = ctx.bindingConfig.bindings.find(b=>b.id===bindingId);
  if (!binding) fail('STRATEGY_TARGET');
  const kind = rebuildMode(binding);
  if (kind==='host') fail('STRATEGY_HOST');
  if (!kind) fail('STRATEGY_READ_ONLY');
  const mode = kind==='direct' ? 'apply' : 'queue';
  const scope = rebuildScope(ctx,binding);
  const plan = {memoryId:ctx.memoryId,bindingId,mode,policy};
  const fingerprint = digest(['sm16-v1',plan,ctx.bindingConfig,scope]);
  return {binding,scope,plan:{...plan,fingerprint}};
}

function executePlan(ctx,input,apply) {
  const {memoryId} = ctx, {bindingId} = input;
  const policy = policyOf(input.policy);
  const {scope,binding,plan} = snapshot(ctx,bindingId,policy);
  if (input.action==='execute' && (input.confirmed!==true || input.fingerprint!==plan.fingerprint)) fail('STRATEGY_STALE');
  const args = rebuildRequestCliArgs({...policy,bindingId,trigger:'web'});
  const page = input.page===undefined ? 1 : input.page;
  if (!Number.isSafeInteger(page) || page<1) fail('STRATEGY_INPUT');
  const preview = run(memoryId,args,apply ? null : page);
  if (preview.status!==0 || !/====== DRY RUN ======/.test(preview.stdout)) fail('STRATEGY_PREVIEW');
  const {marker} = require('./injection-originals');
  const lines = preview.stdout.split('\n');
  const details = lines.find(line=>line.startsWith(marker));
  const {raw,watermarkFeelingId,...stats} = parseRebuildDryRun(lines.filter(line=>!line.startsWith(marker)).join('\n'),binding.provider);
  if (stats.windowDays!==policy.windowDays || stats.estimatedOutputBytes===null || stats.fullArchiveBytes===null) fail('STRATEGY_PREVIEW');
  stats.injectedRules ??= 0;
  stats.reductionPercent = stats.fullArchiveBytes ? (1-stats.estimatedOutputBytes/stats.fullArchiveBytes)*100 : null;
  // A live conversation, rule, anchor, layout or policy may have changed during dry-run.
  if (snapshot(context(memoryId),bindingId,policy).plan.fingerprint!==plan.fingerprint) fail('STRATEGY_STALE');
  if (!apply) {
    if (!details) fail('STRATEGY_PREVIEW');
    const originals = JSON.parse(Buffer.from(details.slice(marker.length),'base64').toString('utf8'));
    return {...plan,stats,originals};
  }
  const response = {memoryId,bindingId,mode:plan.mode};
  const queued = plan.mode==='queue';
  const result = run(memoryId,[...args,queued?'--queue':'--apply']);
  // After dispatch we can no longer promise zero writes. Never retry an uncertain result.
  if (result.status!==0) {
    const pending = !queued && fs.existsSync(scope.file.replace(/\.jsonl$/i,'.rebuilt.jsonl'));
    return {...response,status:pending?'pending_replace':'unknown'};
  }
  if (queued) {
    try {
      const receipt = JSON.parse(result.stdout);
      if (receipt.queued===true && receipt.threadId===memoryId && receipt.bindingId===bindingId && receipt.requestId &&
          queuedFor(memoryId).some(row=>row.bindingId===bindingId && row.requestId===receipt.requestId)) {
        return {...response,status:'queued',requestId:receipt.requestId};
      }
    } catch {}
    return {...response,status:'unknown'};
  }
  try {
    verifyRebuild(memoryId,binding,scope,result.stdout);
    const check = run(memoryId,['--binding',bindingId,'--check']);
    if (check.status===0 && JSON.parse(check.stdout).healthy===true) return {...response,status:'restart_required',
      message:'已应用，请立即完整重启 Codex/app-server，重启前不要继续对话。'};
  } catch {}
  return {...response,status:'check_failed',message:'已写入但检查失败，勿重复应用。请停止当前对话并核对备份。'};
}

const fields = {
  read:['action','bindingId'],save:['action','bindingId','revision','policy','dshThreshold'],
  preview:['action','bindingId','policy','page'],execute:['action','bindingId','policy','fingerprint','confirmed'],
};
function strategy(memoryId,input,apply=false) {
  if (!input || !Object.hasOwn(fields,input.action) || typeof input.action!=='string' ||
      Object.keys(input).some(k=>!fields[input.action].includes(k)) || typeof apply!=='boolean' ||
      (apply && !['save','execute'].includes(input.action))) fail('STRATEGY_INPUT');
  const ctx = context(memoryId);
  if (input.action==='read') return project(ctx,input.bindingId);
  if (ctx.layout!=='memory-v1') fail('STRATEGY_READ_ONLY');
  const action = () => {
    const current = apply ? context(memoryId) : ctx;
    if (current.root!==ctx.root) fail('STRATEGY_STALE');
    return input.action==='save' ? savePolicy(current,input,apply) : executePlan(current,input,apply);
  };
  if (!apply) return action();
  // Share the per-memory lock with SM-04: a second GUI cannot switch targets
  // or submit another rebuild while validating and consuming this plan.
  return withFileLockSync(path.join(ctx.root,'.window-action.lock'),action,{staleMs:Infinity});
}
module.exports = {strategy};
