'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {context,policyOf,savedPolicy,digest,fail} = require('./injection-policy');
const {rebuildScope,rebuildMode,verifyRebuild} = require('./window-actions');
const {buildRebuildPreview,checkIntegrityFile} = require('./rebuild-workbench');
const {normalizeRebuildRequest} = require('./rebuild-request');
const {withFileLockSync} = require('../lib/file-lock');

function snapshot(memoryId, input, requestId = null) {
  const ctx = context(memoryId);
  const {bindingId,windowDays,toolPairs} = input;
  const binding = ctx.bindingConfig?.bindings.find(b=>b.id===bindingId);
  if (ctx.layout!=='memory-v1' || !binding || binding.enabled===false || !rebuildMode(binding)) fail('TRIM_TARGET');
  if (rebuildMode(binding)==='host') fail('TRIM_HOST');
  const scope = rebuildScope(ctx,binding,requestId);
  const saved = savedPolicy(memoryId,bindingId);
  const policy = policyOf({windowDays,toolPairs,summaryLimit:saved?.summaryLimit ?? 0,
    minImportance:saved?.minImportance ?? 0,watermark:false});
  const base = digest(['trim-v1',memoryId,ctx.bindingConfig,bindingId,scope,policy]);
  return {binding,scope,policy,base};
}

function inspect(memoryId,input) {
  const state = snapshot(memoryId,input);
  const {binding,scope,policy} = state;
  const preview = buildRebuildPreview(memoryId,{binding,...policy});
  if (preview.file!==scope.file || preview.malformed) fail('TRIM_SOURCE');
  const {items,tools,activeDates,runtime,currentThreadBytes} = preview;
  const request = normalizeRebuildRequest({...policy,bindingId:binding.id,trigger:'web',
    excludedMessages:input.excludedMessages,excludedTools:input.excludedTools});
  if (input.action) {
    for (const [key,rows] of [['excludedMessages',items],['excludedTools',tools]]) {
      const ids = input[key], allowed = new Set(rows.map(r=>r.id));
      if (!Array.isArray(ids) || ids.length!==request.trim[key].length ||
          ids.some((id,i)=>id!==request.trim[key][i] || !allowed.has(id))) fail('TRIM_SELECTION');
    }
    if (!input.excludedMessages.length && !input.excludedTools.length) fail('TRIM_SELECTION');
  }
  return {...state,request,view:{items,tools,activeDates,runtime,currentThreadBytes,
    bindingId:binding.id,windowDays:policy.windowDays,toolPairs:policy.toolPairs}};
}

function selected(base,request) {
  return digest([base,request.context,request.summary,request.trim]);
}

// Both immediate apply and delayed Claude consumption must see the exact
// snapshot used for dry-run. Only the claim currently being consumed is exempt.
function guarded(request,binding,run) {
  const {threadId,bindingId,requestId,trimFingerprint} = request;
  const root = context(threadId).root;
  return withFileLockSync(path.join(root,'.window-action.lock'),()=>{
    const state = snapshot(threadId,{bindingId,...request.context},requestId);
    if (state.scope.file!==binding?.resolvedThreadFile || state.binding.provider!==binding.provider ||
        selected(state.base,request)!==trimFingerprint) fail('TRIM_STALE');
    return run(state.scope);
  },{staleMs:Infinity});
}

const fileHash = file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function verify(memoryId,binding,scope,stdout) {
  // Permanent trim precedes the ordinary rebuild backup. Never keep a copy
  // of the excluded text: the expected hash is of the already trimmed file.
  if (binding.provider==='codex') verifyRebuild(memoryId,binding,scope,stdout);
  else {
    const name = /^\[rebuild\]\s+backup: (.+)$/m.exec(stdout)?.[1];
    if (!name || path.basename(name)!==name || !name.startsWith(path.basename(scope.file)+'.bak.') ||
        fileHash(path.join(path.dirname(scope.file),name))!==scope.target) fail('TRIM_BACKUP');
  }
  const {healthy,issues} = checkIntegrityFile(scope.file,binding.provider,memoryId);
  return {healthy,issues};
}
module.exports = {inspect,snapshot,selected,guarded,fileHash,verify};
