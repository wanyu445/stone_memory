'use strict';
const path = require('node:path');
const {createHash} = require('node:crypto');
const {getMemoryContext, listMemoryIds} = require('../config');
const {assertNoSymlinkInPath, writePrivateFile} = require('../security/local-data-permissions');
const {withFileLockSync} = require('../lib/file-lock');
const {readRebuildState} = require('./rebuild-log');

const dimensions = {windowDays:[1,3650],toolPairs:[0,10000],summaryLimit:[0,100000],minImportance:[0,5]};
function fail(code) { throw Object.assign(Error(code), {code}); }
function digest(value) { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
function policyOf(input) {
  if (!input || typeof input.watermark !== 'boolean' || Object.keys(input).length !== 5) fail('STRATEGY_INPUT');
  const policy = {};
  for (const [name,[min,max]] of Object.entries(dimensions)) {
    const value = input[name];
    if (!Number.isInteger(value) || value < min || value > max) fail('STRATEGY_INPUT');
    policy[name] = value;
  }
  return {...policy,watermark:input.watermark};
}

// Shared memory.rebuild fields consumed by the compatible DSH host (#228).
function thresholdOf(value) {
  if (!value || Object.keys(value).length!==2 || typeof value.thresholdRebuildEnabled!=='boolean' ||
      !Number.isInteger(value.thresholdTokens) || value.thresholdTokens<1000 || value.thresholdTokens>100000000) fail('STRATEGY_INPUT');
  return {thresholdRebuildEnabled:value.thresholdRebuildEnabled,thresholdTokens:value.thresholdTokens};
}

function defaultsFor(ctx) {
  const base = ctx.memoryConfig?.rebuild || ctx.config;
  const strategy = base.strategy || {};
  return policyOf({windowDays:base.windowDays ?? 1,toolPairs:base.keepToolPairs ?? 15,
    summaryLimit:strategy.summaryLimit ?? 0,minImportance:strategy.minImportance ?? 0,watermark:strategy.watermark ?? false});
}
// No policy on disk means that legacy CLI / MCP defaults remain untouched.
function savedPolicy(memoryId, bindingId) {
  const ctx = getMemoryContext(memoryId);
  const strategy = ctx.memoryConfig?.rebuild?.strategy;
  if (!strategy) return null;
  const id = bindingId || ctx.bindingConfig?.primaryBindingId;
  const binding = ctx.bindingConfig?.bindings.find(b=>b.id===id);
  const row = binding && strategy.overrides?.[id];
  if (row && row.createdAt === binding.createdAt) return policyOf(row.policy);
  return strategy.configured ? defaultsFor(ctx) : null;
}

function context(memoryId) {
  if (typeof memoryId !== 'string' || !/^[\w][\w.:-]*$/.test(memoryId) || !listMemoryIds().includes(memoryId)) fail('STRATEGY_TARGET');
  const ctx = getMemoryContext(memoryId);
  if (ctx.memoryId !== memoryId) fail('STRATEGY_TARGET');
  for (const name of ['memory.json','bindings.json','logs/rebuild-state.json']) assertNoSymlinkInPath(path.join(ctx.root,name));
  return ctx;
}
function project(ctx,bindingId=null) {
  const {memoryId} = ctx;
  const readOnly = ctx.layout !== 'memory-v1';
  const windows = require('./window-actions');
  const config = readOnly ? windows.execute(memoryId,null) : ctx.bindingConfig;
  const defaults = defaultsFor(ctx);
  const strategy = ctx.memoryConfig?.rebuild?.strategy;
  const bindings = config.bindings.map(b=>{
    const entry = strategy?.overrides?.[b.id];
    const override = entry && entry.createdAt === b.createdAt ? policyOf(entry.policy) : null;
    const mode = readOnly ? null : windows.rebuildMode(b);
    return {bindingId:b.id,provider:b.provider,enabled:b.enabled!==false,mode:mode==='direct'?'apply':mode,
      override,effective:override || defaults};
  });
  const selected = bindings.find(b=>b.bindingId===bindingId);
  if (bindingId!==null && !selected) fail('STRATEGY_TARGET');
  const state = selected ? readRebuildState(memoryId) : {};
  function scoped(key) {
    const row = state[key+'ByBinding']?.[bindingId] || state[key];
    return selected && row?.bindingId===bindingId ? row : null;
  }
  const usageRecord = scoped('contextUsage');
  let usage = null;
  if (Number.isFinite(usageRecord?.usedTokens) && usageRecord.usedTokens>=0) {
    const inputTokens = usageRecord.usedTokens;
    const limit = Number(ctx.memoryConfig?.rebuild?.contextWindowTokens || ctx.config.contextWindowTokens || usageRecord.detectedMaxTokens || usageRecord.maxTokens);
    usage = {inputTokens,contextWindow:limit>0?limit:null,percent:limit>0?Math.round(inputTokens/limit*1000)/10:null,updatedAt:usageRecord.updatedAt || usageRecord.observedAt || null,observedAt:usageRecord.observedAt || null};
  }
  const row = scoped('lastCompleted');
  const fields = ['completedAt','recentMessages','retainedMessages','retainAnchors','injectedFeelings','injectedRules','preservedToolPairs','originalBytes','contextBytes','windowDays','trigger','runtime','outputLines'];
  const lastCompleted = row?.status==='completed' ? Object.fromEntries(fields.map(k=>[k,row[k]??null])) : null;
  const suggestion = !selected ? '请选择目标窗口' : selected.mode==='host' ? '请在目标宿主会话内执行 /rebuild' :
    !selected.mode ? '该窗口只读' : !usage ? '尚无此窗口的用量报告' : !usage.contextWindow ? '尚无上下文上限，无法估算占用比例' :
    usage.percent>=80 ? '上下文用量较高，建议先试算重建' : '当前用量未达到 80%，可按需试算';
  const rebuild = ctx.memoryConfig?.rebuild || {};
  const threshold = {thresholdRebuildEnabled:rebuild.thresholdRebuildEnabled===true,thresholdTokens:rebuild.thresholdTokens ?? 250000};
  const dshThreshold = selected?.mode==='host' && selected.enabled ? threshold : null;
  const revision = digest([memoryId,defaults,config,strategy,threshold]);
  return {memoryId,bindingId,primaryBindingId:config.primaryBindingId || null,bindings,defaults,revision,readOnly,usage,lastCompleted,suggestion,dshThreshold};
}
function savePolicy(ctx,input,apply) {
  const {bindingId,revision,policy} = input;
  if (bindingId!==null && (typeof bindingId!=='string'||!bindingId)) fail('STRATEGY_INPUT');
  if (ctx.layout!=='memory-v1') fail('STRATEGY_READ_ONLY');
  function commit(){
    const current = context(ctx.memoryId);
    if (current.root!==ctx.root || current.layout!=='memory-v1') fail('STRATEGY_STALE');
    const before = project(current,bindingId);
    if (revision!==before.revision) fail('STRATEGY_STALE');
    const memory = current.memoryConfig;
    const rebuild = memory.rebuild ||= {};
    const strategy = rebuild.strategy ||= {};
    const binding = current.bindingConfig.bindings.find(b=>b.id===bindingId);
    if (Object.hasOwn(input,'dshThreshold')) {
      if (!before.dshThreshold) fail('STRATEGY_READ_ONLY');
      Object.assign(rebuild,thresholdOf(input.dshThreshold));
    } else if (!Object.hasOwn(input,'policy')) fail('STRATEGY_INPUT');
    if (Object.hasOwn(input,'policy')) {
      if (!bindingId) {
        const {windowDays,toolPairs,summaryLimit,minImportance,watermark} = policyOf(policy);
        Object.assign(rebuild,{windowDays,keepToolPairs:toolPairs});
        Object.assign(strategy,{configured:true,summaryLimit,minImportance,watermark});
      } else {
        if (!before.bindings.find(b=>b.bindingId===bindingId).mode) fail('STRATEGY_READ_ONLY');
        strategy.overrides ||= {};
        if (policy===null) delete strategy.overrides[bindingId];
        else strategy.overrides[bindingId] = {createdAt:binding.createdAt,policy:policyOf(policy)};
      }
    }
    if (!apply) return {memoryId:ctx.memoryId,valid:true,applied:false};
    strategy.generation = (strategy.generation || 0)+1;
    memory.updatedAt = new Date().toISOString();
    writePrivateFile(path.join(current.root,'memory.json'),JSON.stringify(memory,null,2));
    return project(context(ctx.memoryId),bindingId);
  }
  return apply ? withFileLockSync(path.join(ctx.root,'.memory-settings.lock'),commit) : commit();
}
module.exports = {context,project,policyOf,savedPolicy,savePolicy,fail,digest};
