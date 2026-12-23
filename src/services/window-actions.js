'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { getMemoryContext, listMemoryIds } = require('../config');
const { withFileLockSync } = require('../lib/file-lock');
const { openReadDatabase, openDatabase } = require('../storage/database');
const { MemoryStore } = require('../storage/memory-store');
const config = require('./memory-binding-config');
const history = require('./memory-bindings');

const actions = new Set(['primary', 'enable', 'disable', 'remove', 'rebuild', 'import', 'revert']);
function fail(code) { throw Object.assign(new Error(code), { code }); }
function digest(value) { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
function fileHash(file) { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function fileProvider(b) { return b.provider === 'codex' || b.provider === 'claude'; }

function rebuildMode(binding) {
  if (binding.readOnly || binding.mode === 'import_only') return null;
  if (binding.provider === 'codex') return 'direct';
  if (binding.provider === 'claude') return 'queue';
  return binding.provider === 'dsh' ? 'host' : null;
}

function inventory(ctx) {
  const { memoryId } = ctx;
  const legacy = ctx.layout !== 'memory-v1';
  const db = openReadDatabase(path.join(ctx.root, 'memory'));
  try {
    const store = { db, threadId: memoryId };
    const rows = legacy ? (db ? history.listBindings(store) : []) : config.readBindingConfig(memoryId).bindings;
    let primaryBindingId = legacy ? null : ctx.bindingConfig.primaryBindingId || null;
    if (legacy) {
      const externalThreadId = ctx.config.externalThreadId || ctx.legacyKey;
      let primary = rows.find(b => b.externalThreadId === externalThreadId);
      if (!primary) {
        primary = { id: `legacy-config:${externalThreadId}`, provider: ctx.config.runtime || 'claude', externalThreadId, mode: 'primary' };
        rows.unshift(primary);
      }
      primaryBindingId = primary.id;
    }
    const batches = new Map();
    if (db) for (const batch of history.listImportBatches(store)) {
      if (!batches.has(batch.bindingId)) batches.set(batch.bindingId, []);
      batches.get(batch.bindingId).push({ id: batch.id, status: batch.status, insertedCount: batch.inserted });
    }
    return { memoryId, primaryBindingId, bindings: rows.map(b => {
      const enabled = b.enabled !== false, readOnly = legacy || !!b.readOnly;
      return { id: b.id, provider: b.provider, externalThreadId: b.externalThreadId || '', enabled,
        mode: b.id === primaryBindingId ? 'primary' : b.mode || 'parallel', readOnly,
        rebuildMode: readOnly ? null : rebuildMode(b),
        canImport: !readOnly && enabled && fileProvider(b), batches: batches.get(b.id) || [] };
    }) };
  } finally { db?.close(); }
}

function sourceFor(binding, rebuilding = false) {
  if (!rebuilding && binding.enabled === false) fail('WINDOW_DISABLED');
  if (!fileProvider(binding)) fail('WINDOW_UNSUPPORTED');
  const file = config.resolveBindingSource(binding)?.resolvedThreadFile;
  if (!file || !fs.lstatSync(file).isFile() || !file.endsWith('.jsonl')) fail('WINDOW_SOURCE');
  // 旧解析器可能沿 fork 找到后继窗口。未经确认不能把后继当成当前绑定。
  const { runtimeSessionMeta } = require('../lib/thread-session-file');
  const actual = runtimeSessionMeta(file, binding.provider).id;
  if (actual ? actual !== binding.externalThreadId : !path.basename(file,'.jsonl').endsWith(binding.externalThreadId)) fail('WINDOW_SOURCE');
  const rel = path.relative(fs.realpathSync(binding.sessionRoot), fs.realpathSync(file));
  if (rel.startsWith('..'+path.sep) || path.isAbsolute(rel)) fail('WINDOW_SOURCE');
  return file;
}

function historyAction(ctx, binding, input, plan, confirm, write) {
  const { memoryId } = ctx, { bindingId, batchId, action } = input;
  const memoryDir = path.join(ctx.root, 'memory');
  // 不构造可写 MemoryStore：其构造器会清理与本次批次无关的旧消息。
  const db = write ? openDatabase(memoryDir) : openReadDatabase(memoryDir);
  if (!db) fail('WINDOW_BATCH');
  const store = { db, memoryDir, threadId: memoryId, removeInjectedMemoryBlocks() {},
    insertMessagesDetailed: MemoryStore.prototype.insertMessagesDetailed,
    logConversationFilters: MemoryStore.prototype.logConversationFilters };
  function run() {
    if (action === 'revert') {
      const batch = db.prepare('SELECT * FROM binding_import_batches WHERE memory_id=? AND binding_id=? AND id=?').get(memoryId, bindingId, batchId);
      if (!batch || batch.status !== 'applied') fail('WINDOW_BATCH');
      const preview = history.previewRevertImport(store, batchId);
      if (!preview.reversible) fail('WINDOW_MINED');
      const messages = db.prepare('SELECT message_id,binding_id,timestamp,text FROM messages WHERE thread_id=? AND import_batch_id=? ORDER BY message_id').all(memoryId,batchId);
      if (messages.some(row => row.binding_id !== bindingId)) fail('WINDOW_BATCH');
      Object.assign(plan, { batchId, count: messages.length });
      confirm([batch, messages]);
      if (!write) return plan;
      return { batchId, count: history.revertBindingImport(store, batchId).removed };
    }
    const source = sourceFor(binding);
    const { loaded, preview } = history.planBindingHistory(store, bindingId, source);
    if (loaded.binding.externalThreadId !== binding.externalThreadId || loaded.binding.provider !== binding.provider) fail('WINDOW_SOURCE');
    if (!loaded.binding.enabled) fail('WINDOW_DISABLED');
    const duplicate = db.prepare("SELECT 1 FROM binding_import_batches WHERE memory_id=? AND binding_id=? AND source_fingerprint=? AND status='applied'").get(memoryId, bindingId, loaded.fingerprint);
    if (duplicate) fail('WINDOW_DUPLICATE');
    Object.assign(plan, { count: preview.imported, duplicates: preview.duplicates });
    const previous = db.prepare('SELECT id,status FROM binding_import_batches WHERE memory_id=? AND binding_id=? ORDER BY id').all(memoryId,bindingId);
    confirm([source, loaded.fingerprint, preview, previous]);
    if (!write) return plan;
    const result = history.applyLoadedBindingImport(store, bindingId, loaded);
    if (result.inserted !== plan.count || result.duplicates !== plan.duplicates) fail('WINDOW_STALE');
    return { batchId: result.batchId, count: result.inserted };
  }
  try { return write ? db.transaction(run).immediate() : db.transaction(run)(); }
  finally { db.close(); }
}

// 原生命令按库（而非按窗口）覆盖队列，Codex 直接应用也会清理同库队列。
function queuedFor(memoryId) {
  const { DEFAULT_QUEUE_FILE, readQueue } = require('./rebuild-queue');
  return [DEFAULT_QUEUE_FILE, DEFAULT_QUEUE_FILE + '.processing'].flatMap(file => {
    if (!fs.existsSync(file)) return [];
    if (!fs.lstatSync(file).isFile()) fail('WINDOW_BUSY');
    return readQueue(file).filter(row => row.threadId === memoryId);
  });
}
function rebuildScope(ctx, binding, consumingRequestId = null) {
  const file = sourceFor(binding, true);
  if (queuedFor(ctx.memoryId).some(row => row.requestId !== consumingRequestId) || fs.existsSync(file.replace(/\.jsonl$/i,'.rebuilt.jsonl'))) fail('WINDOW_BUSY');
  const { dev, ino, size, mtimeNs, ctimeNs } = fs.statSync(file,{bigint:true});
  const files = [];
  function collect(name) {
    const absolute = path.join(ctx.root,name);
    if (!fs.existsSync(absolute)) return;
    const stat = fs.lstatSync(absolute);
    if (stat.isDirectory()) for (const entry of fs.readdirSync(absolute).sort()) collect(path.join(name,entry));
    else if (stat.isFile()) files.push([name,fileHash(absolute)]);
    else fail('WINDOW_SOURCE');
  }
  for (const name of ['memory.json','rules','memory/archive/full','retain-config.json','memory/retain-config.json']) collect(name);
  const db = openReadDatabase(path.join(ctx.root,'memory'));
  try {
    const hash = createHash('sha256');
    if (db) for (const table of ['feelings','messages']) {
      for (const row of db.prepare(`SELECT * FROM ${table} WHERE thread_id=? ORDER BY rowid`).iterate(ctx.memoryId)) hash.update(JSON.stringify(row));
    }
    return { file, identity:[dev,ino,size,mtimeNs,ctimeNs].map(String), target: fileHash(file), files, content: hash.digest('hex') };
  } finally { db?.close(); }
}
function rebuild(memoryId, bindingId, mode) {
  const cwd = path.resolve(__dirname,'../..');
  const args = [path.join(cwd,'bin/stmem'),'rebuild','--memory',memoryId,'--binding',bindingId,'--trigger','web'];
  if (mode) {
    if (queuedFor(memoryId).length) fail('WINDOW_BUSY');
    args.push(mode === 'queue' ? '--queue' : '--apply');
  }
  const result = spawnSync(process.execPath,args,{ cwd, encoding:'utf8', maxBuffer:32*1024*1024 });
  if (result.status !== 0) fail('WINDOW_FAILED');
  return result.stdout;
}
function verifyRebuild(memoryId,binding,scope,stdout) {
  const { validateCodexRebuildOutput } = require('./codex-session-meta');
  const backup = stdout.split('\n').find(line=>line.startsWith('[codex-rebuild] backup: '))?.trimEnd().slice('[codex-rebuild] backup: '.length);
  if (!backup || path.basename(backup)!==backup || !backup.startsWith(path.basename(scope.file)+'.bak.')) fail('WINDOW_FAILED');
  if (fileHash(path.join(path.dirname(scope.file),backup)) !== scope.target) fail('WINDOW_FAILED');
  validateCodexRebuildOutput(fs.readFileSync(scope.file,'utf8'),binding.externalThreadId);
  const state = require('./rebuild-log').readRebuildState(memoryId).lastCompleted;
  if (state?.bindingId !== binding.id || state.status !== 'completed' || state.runtime !== 'codex') fail('WINDOW_FAILED');
}

function actionFor(ctx, input, apply) {
  const { memoryId } = ctx, { action, bindingId } = input;
  const snapshot = config.readBindingConfig(memoryId);
  const binding = snapshot.bindings.find(b => b.id === bindingId);
  if (!binding) fail('WINDOW_NOT_FOUND');
  if (binding.readOnly) fail('WINDOW_READ_ONLY');
  if (snapshot.primaryBindingId === bindingId && ['remove','primary'].includes(action)) fail('WINDOW_PRIMARY');
  if (action === 'primary' && binding.enabled === false) fail('WINDOW_DISABLED');
  if (action === 'primary' && binding.mode === 'import_only') fail('WINDOW_UNSUPPORTED');
  const target = { memoryId, action, bindingId };
  const plan = { ...target, stoppedBindingIds: [] };
  function confirm(scope) {
    const token = digest(['window-v1', snapshot, { ...plan, token: undefined }, scope]);
    if (apply && input.token !== token) fail('WINDOW_STALE');
    if (apply && digest(config.readBindingConfig(memoryId)) !== digest(snapshot)) fail('WINDOW_STALE');
    plan.token = token;
  }
  const result = { applied:true, ...target };
  if (action === 'import' || action === 'revert') {
    const preview = historyAction(ctx,binding,input,plan,confirm,false);
    if (!apply) return preview;
    return { ...result, ...historyAction(ctx,binding,input,plan,confirm,true) };
  }
  if (action === 'rebuild') {
    const mode = rebuildMode(binding);
    if (!mode || mode === 'host') fail('WINDOW_UNSUPPORTED');
    result.rebuildMode = plan.rebuildMode = mode;
    const scope = rebuildScope(ctx,binding);
    confirm(scope);
    if (!apply) return plan;
    // 原生 dry-run 可能初始化规则目录，不在只读请求中执行。
    rebuild(memoryId,bindingId);
    confirm(rebuildScope(getMemoryContext(memoryId),binding));
    const stdout = rebuild(memoryId,bindingId,mode);
    if (mode === 'queue') {
      const receipt = JSON.parse(stdout);
      if (!receipt.queued || receipt.threadId!==memoryId || receipt.bindingId!==bindingId || !receipt.requestId ||
          !queuedFor(memoryId).some(row=>row.bindingId===bindingId && row.requestId===receipt.requestId)) fail('WINDOW_FAILED');
      result.queued = true;
    } else verifyRebuild(memoryId,binding,scope,stdout);
  } else {
    const preview = action === 'primary' ? config.planBindingPrimary(memoryId,bindingId) : config.planBindingState(memoryId,bindingId,action);
    if (!preview.changed) fail('WINDOW_STALE');
    plan.stoppedBindingIds = preview.stoppedBindingIds || [];
    if (plan.stoppedBindingIds.includes(bindingId)) fail('WINDOW_CAPACITY');
    confirm(preview);
    if (!apply) return plan;
    if (action === 'primary') config.applyBindingPrimary(memoryId,bindingId);
    else config.applyBindingState(memoryId,bindingId,action);
  }
  return result;
}

function execute(memoryId, input, apply = false) {
  try {
    if (typeof apply !== 'boolean' || typeof memoryId !== 'string' || !/^[\w.:-]+$/.test(memoryId) || ['.','..'].includes(memoryId)) fail('WINDOW_INPUT');
    if (!listMemoryIds().includes(memoryId)) fail('WINDOW_NOT_FOUND');
    const ctx = getMemoryContext(memoryId);
    if (ctx.memoryId !== memoryId) fail('WINDOW_NOT_FOUND');
    if (input === null && !apply) return inventory(ctx);
    if (!input || !actions.has(input.action) || typeof input.bindingId !== 'string' || !input.bindingId ||
        Object.keys(input).some(k=>!['action','bindingId','batchId','token'].includes(k))) fail('WINDOW_INPUT');
    if (input.action === 'revert' ? typeof input.batchId !== 'string' || !input.batchId : input.batchId !== undefined) fail('WINDOW_INPUT');
    if (ctx.layout !== 'memory-v1') fail('WINDOW_READ_ONLY');
    if (!apply) return actionFor(ctx,input,false);
    if (typeof input.token !== 'string' || !/^[\da-f]{64}$/.test(input.token)) fail('WINDOW_STALE');
    return withFileLockSync(path.join(ctx.root,'.window-action.lock'),()=>actionFor(getMemoryContext(memoryId),input,true),{staleMs:Infinity});
  } catch (error) {
    if (/^WINDOW_[A-Z_]+$/.test(error.message)) fail(error.message);
    if (error.code === 'SQLITE_BUSY' || /^file lock timeout/.test(error.message)) fail('WINDOW_BUSY');
    if (error.code === 'ENOENT') fail('WINDOW_SOURCE');
    fail('WINDOW_FAILED');
  }
}
module.exports = { execute, rebuildMode, rebuildScope, verifyRebuild, queuedFor };
