// Canonical, model-independent memory delivery for hosts without thread files.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { cleanConversationMessage } = require('../lib/assistant-reply');
const { getMemoryContext, getMemoryRuntimeConfig } = require('../config');
const { MemoryStore } = require('../storage/memory-store');
const { listRules } = require('./rule-store');
const { writeJson: atomicWriteJson } = require('./memory-setup');
const { loadRetainConfig, loadInjectableFeelings, selectRebuildFeelings, loadRetainResolutionContext, buildFragmentWindows } = require('./thread-rebuilder');

const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function rejectLink(file) {
  if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Gateway state symlinks are not supported');
  return file;
}
function writeJson(file, value) {
  const directory = path.dirname(file);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  for (const candidate of [directory, file]) {
    if (fs.existsSync(candidate) && fs.lstatSync(candidate).isSymbolicLink()) throw new Error('Gateway state symlinks are not supported');
  }
  fs.chmodSync(directory, 0o700);
  atomicWriteJson(file, value);
}
function root(memoryId) {
  const context = getMemoryContext(memoryId);
  if (context.memoryId !== memoryId) throw new Error('Memory identity mismatch');
  return rejectLink(path.join(context.root, 'gateway'));
}
function read(file, fallback) {
  rejectLink(path.dirname(file));
  rejectLink(file);
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}
function safeId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/u.test(value)) throw new Error('Invalid gateway identity');
  return value;
}
function normalizeSettings(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid gateway settings');
  const result = {};
  for (const [key, max] of [['summaryLimit', 100000], ['minImportance', 5], ['characterBudget', 2000000]]) {
    const value = Object.hasOwn(input, key) ? input[key] : 0;
    if (!Number.isSafeInteger(value) || value < 0 || value > max) throw new Error('Invalid gateway selection setting');
    result[key] = value;
  }
  return result;
}
function settings(memoryId) {
  const stored = read(path.join(root(memoryId), 'settings.json'), null);
  const config = getMemoryRuntimeConfig(memoryId);
  return { revision: stored?.revision || 0, ...normalizeSettings(stored || {
    summaryLimit: config.mcpRebuildDefaultsEnabled ? config.mcpSummaryLimit : 0,
    minImportance: config.mcpRebuildDefaultsEnabled ? config.mcpMinImportance : 0,
  }) };
}
function memoryBlock(memoryId, options = null, { pack = false } = {}) {
  const context = getMemoryContext(memoryId);
  const memoryDir = path.join(context.root, 'memory');
  const policy = options ? normalizeSettings(options) : settings(memoryId);
  const injectable = loadInjectableFeelings(memoryDir, memoryId, { quiet: true });
  const anchors = loadRetainConfig(path.join(memoryDir, 'retain-config.json'));
  const protectedIds = new Set([...Object.keys(anchors.retain || {}), ...Object.keys(anchors.eventAnchors || {})]);
  const selected = selectRebuildFeelings(injectable, { ...policy, protectedIds });
  const rules = listRules(memoryId).filter(row => row.injected && row.content.trim());
  let feelings = selected.selected.slice();
  // Pack is a separate output of the same selector: never read archive rows,
  // even when a retained feeling is protected or the caller supplies extra flags.
  let retained = [];
  if (!pack && feelings.some(row => Object.hasOwn(anchors.retain || {}, row.id))) {
    const timeline = loadRetainResolutionContext(memoryDir, memoryId);
    const windows = buildFragmentWindows(feelings, timeline.feelings, timeline.messages, anchors.retain);
    retained = timeline.messages.filter((_, index) => windows.msgInFragment.has(index));
  }
  const outgoing = rules.map(row => ({ role: 'system', content: '<!-- stmem-rule: ' + row.name + ' -->\n' + row.content }));
  const prefix = '<memory_context>\n' + (pack ? '以下是历史记忆摘要。' : '以下是过去对话中的记忆与用户指定保留的原文，作为背景理解，不需要逐条回应。') + '\n';
  const suffix = '\n</memory_context>';
  const originals = retained.length ? ['用户指定保留的原文片段：\n' + retained.map(row => row.timestamp + ' ' + row.type + ': ' + row.text).join('\n\n')] : [];
  // 同一日期的多条记忆共用一个日期标题；只有相邻日期变化时才重新显示。
  const sections = rows => {
    let previousDate;
    return rows.map(row => {
      const date = row.date || '';
      const heading = date && date !== previousDate ? date + '\n' : '';
      previousDate = date;
      return heading + row.content;
    });
  };
  const total = rows => {
    const count = rows.length + originals.length;
    const size = sections(rows).reduce((sum, section) => sum + section.length, originals[0]?.length || 0);
    return fixed + (count ? prefix.length + size + 2 * (count - 1) + suffix.length : 0);
  };
  const fixed = outgoing.reduce((sum, row) => sum + row.content.length, 0);
  if (policy.characterBudget) {
    let active = feelings.slice();
    for (const row of feelings) {
      if (total(active) <= policy.characterBudget) break;
      if (protectedIds.has(String(row.id))) continue;
      const index = active.indexOf(row);
      if (index >= 0) active.splice(index, 1);
    }
    feelings = active;
    if (total(feelings) > policy.characterBudget) throw new Error('字符预算不足以容纳启用规则和受保护锚点；请提高预算');
  }
  const contentSections = [...sections(feelings), ...originals];
  if (contentSections.length) outgoing.push({ role: 'system', content: prefix + contentSections.join('\n\n') + suffix });
  const characters = total(feelings);
  const stats = { rules: rules.length, summaries: feelings.length, retainedMessages: retained.length,
    protectedCount: selected.protectedCount, characters };
  const references = feelings.map(row => String(row.id));
  const block = { schema: 'stone-memory-block', schemaVersion: 1, memoryId, settings: policy,
    settingsRevision: settings(memoryId).revision, messages: outgoing, stats, references };
  block.planHash = digest([pack, memoryId, block.settingsRevision, normalizeSettings(policy), outgoing, references]);
  return block;
}
function applySettings(memoryId, input) {
  if (!input.settings) throw new Error('Missing gateway settings');
  const directory = root(memoryId);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const lock = path.join(directory, 'settings.lock');
  const fd = fs.openSync(lock, 'wx', 0o600);
  try {
    const block = memoryBlock(memoryId, input.settings);
    if (input.planHash !== block.planHash) throw new Error('记忆或设置已变化，请重新生成预览');
    const next = { ...normalizeSettings(input.settings), revision: settings(memoryId).revision + 1 };
    writeJson(path.join(root(memoryId), 'settings.json'), next);
    return { applied: true, settings: next, effective: 'next_request' };
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(lock);
  }
}
function register(memoryId, input) {
  const session = safeId(input.session);
  const file = path.join(root(memoryId), 'connections.json');
  const connections = read(file, []);
  const existing = connections.find(row => row.session === session);
  if (existing) return existing;
  const row = { session, host: String(input.host || 'gateway').slice(0, 100), registeredAt: new Date().toISOString() };
  writeJson(file, [...connections, row]);
  return row;
}
function receiptPath(memoryId, input) {
  return path.join(root(memoryId), 'receipts', digest([safeId(input.session), safeId(input.requestId)]) + '.json');
}
function prepare(memoryId, input) {
  const file = receiptPath(memoryId, input);
  const fingerprint = digest([input.session, input.requestId, input.userFingerprint, input.modelId]);
  const previous = read(file, null);
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new Error('Request ID reused with different input');
    if (previous.status !== 'prepared') throw new Error('Turn already delivered; reconcile in the host');
    return previous.block;
  }
  register(memoryId, input);
  const block = memoryBlock(memoryId);
  writeJson(file, { session: input.session, requestId: input.requestId, fingerprint,
    modelId: String(input.modelId || '').slice(0, 128), modelName: String(input.modelName || '').slice(0, 200),
    status: 'prepared', preparedAt: new Date().toISOString(), block });
  return block;
}
function complete(memoryId, input) {
  const file = receiptPath(memoryId, input);
  const receipt = read(file, null);
  if (!receipt) throw new Error('Unknown delivery receipt');
  if (!['prepared', 'import_pending', 'imported'].includes(receipt.status)) throw new Error('Delivery was cancelled or failed');
  const rows = input.rows;
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 2 || rows.at(-1).role !== 'assistant') throw new Error('Invalid clean turn');
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!['user', 'assistant'].includes(row.role) || (i === 0 && rows.length === 2 && row.role !== 'user') ||
        typeof row.content !== 'string' || !row.content.trim() || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/u.test(row.timestamp) || !Number.isFinite(Date.parse(row.timestamp))) throw new Error('Invalid clean message');
  }
  const contentHash = digest(rows);
  const expectedRows = rows.map(({role, content, timestamp, externalId, conversationId, metadata}) => cleanConversationMessage({role, content, timestamp, externalId, conversationId, metadata})).filter(row => row.content.trim());
  if (receipt.contentHash && receipt.contentHash !== contentHash) throw new Error('Completed turn identity collision');
  if (receipt.status === 'imported') return { imported: true, replay: true };
  receipt.contentHash = contentHash;
  receipt.messageRefs=expectedRows.map(row=>({externalId:row.externalId||digest([receipt.session,receipt.requestId,row.role]),conversationId:row.conversationId||receipt.session,timestamp:row.timestamp,role:row.role,contentFingerprint:digest(row.content.trim()),...(row.metadata?{metadata:row.metadata}:{})}));
  receipt.stats = receipt.block?.stats || receipt.stats;
  receipt.deliveredAt ||= new Date().toISOString();
  delete receipt.block;
  receipt.status = 'import_pending';
  receipt.rows = rows;
  writeJson(file, receipt);
  const batch = path.join(root(memoryId), 'import-' + path.basename(file));
  writeJson(batch, expectedRows);
  try {
    const result = spawnSync(process.execPath, [path.resolve(__dirname, '../../bin/stmem'), 'import', '--memory', memoryId, '--source', batch, '--apply'],
      { encoding: 'utf8', timeout: 45000, maxBuffer: 32 * 1024 * 1024 });
    if (result.status !== 0 || result.error) throw new Error('Gateway conversation import pending');
    const context = getMemoryContext(memoryId);
    const store = new MemoryStore({ memoryDir: path.join(context.root, 'memory'), threadId: memoryId, readonly: true });
    try {
      const imported = store.listMessages();
      if (!expectedRows.every(row => imported.some(item => Date.parse(item.timestamp) === Date.parse(row.timestamp) && item.type === row.role && item.text === row.content.trim()))) throw new Error('Gateway import acknowledgement incomplete');
    } finally { store.close(); }
    receipt.status = 'imported'; receipt.importedAt = new Date().toISOString(); delete receipt.rows;
    writeJson(file, receipt);
    return { imported: true, replay: false };
  } finally { fs.rmSync(batch, { force: true }); }
}
function fail(memoryId, input) {
  const file = receiptPath(memoryId, input);
  const receipt = read(file, null);
  if (receipt?.status === 'prepared') {
    receipt.status = 'failed'; receipt.failedAt = new Date().toISOString(); delete receipt.block;
    writeJson(file, receipt);
  }
  return { recorded: true };
}
function release(memoryId, input) {
  const file=receiptPath(memoryId,input),receipt=read(file,null);
  if(receipt?.status==='prepared') {
    receipt.status='continued';receipt.continuedAt=new Date().toISOString();delete receipt.block;
    writeJson(file,receipt);
  }
  return {released:true};
}
// Reconstruct delivered text from the authoritative archive, never a second body cache.
function replay(memoryId, input) {
  const receipt = read(receiptPath(memoryId, input), null);
  if (receipt?.status !== 'imported') throw new Error('Delivered reply is unavailable');
  const ref = receipt.messageRefs?.find(row => row.role === 'assistant');
  if (!ref) throw new Error('Delivered reply has no visible assistant text');
  const context = getMemoryContext(memoryId);
  const store = new MemoryStore({ memoryDir:path.join(context.root, 'memory'), threadId:memoryId, readonly:true });
  try {
    const rows = store.db?.prepare("SELECT text FROM messages WHERE thread_id=? AND role='assistant' AND julianday(timestamp)=julianday(?)").all(memoryId, ref.timestamp) || [];
    const row = rows.find(item => digest(item.text.trim()) === ref.contentFingerprint);
    if (!row) throw new Error('Delivered reply was changed or removed');
    return { role:'assistant', content:cleanConversationMessage({ role:'assistant', content:row.text }).content };
  } finally { store.close(); }
}
function retryPending(memoryId) {
  const dir = rejectLink(path.join(root(memoryId), 'receipts'));
  if (!fs.existsSync(dir)) return { retried: 0 };
  let retried = 0;
  for (const name of fs.readdirSync(dir)) {
    if (!/^[a-f0-9]{64}\.json$/u.test(name)) continue;
    const receipt = read(path.join(dir, name), null);
    if (receipt?.status === 'import_pending') { complete(memoryId, receipt); retried++; }
  }
  return { retried };
}
function status(memoryId) {
  const connections = read(path.join(root(memoryId), 'connections.json'), []);
  const dir = rejectLink(path.join(root(memoryId), 'receipts'));
  const receipts = fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => /^[a-f0-9]{64}\.json$/u.test(name)).map(name => read(path.join(dir, name), null)) : [];
  const publicReceipt = row => row ? { session: row.session, status: row.status, modelName: row.modelName,
    preparedAt: row.preparedAt, deliveredAt: row.deliveredAt, importedAt: row.importedAt, failedAt: row.failedAt,
    stats: row.stats || row.block?.stats } : null;
  const latest = receipts.sort((a, b) => String(b.preparedAt).localeCompare(String(a.preparedAt)))[0];
  const delivered = receipts.filter(row => row.deliveredAt).sort((a, b) => b.deliveredAt.localeCompare(a.deliveredAt))[0];
  return { connected: connections.length > 0, connections, latest: publicReceipt(latest), lastDelivery: publicReceipt(delivered),
    pendingImports: receipts.filter(row => row.status === 'import_pending').length,
    pendingReceipts: receipts.filter(row=>row.status==='import_pending').map(row=>({session:row.session,requestId:row.requestId})),settings: settings(memoryId) };
}
function exportConversation(memoryId) {
  const context=getMemoryContext(memoryId);
  const store=new MemoryStore({memoryDir:path.join(context.root,'memory'),threadId:memoryId,readonly:true});
  try{
    const directory=rejectLink(path.join(root(memoryId),'receipts'));
    const refs=fs.existsSync(directory)?fs.readdirSync(directory).filter(name=>/^[a-f0-9]{64}\.json$/u.test(name)).flatMap(name=>{const receipt=read(path.join(directory,name),null);return receipt?.status==='imported'?receipt.messageRefs||[]:[];}):[];
    const messages=store.db?store.db.prepare('SELECT message_seq,timestamp,role,text FROM messages WHERE thread_id=? ORDER BY timestamp,message_seq').all(memoryId):[];
    return {schema:'stone-conversation-export',schemaVersion:1,memoryId,rows:messages.map(row=>{
      const sourceIdentities=refs.filter(ref=>Date.parse(ref.timestamp)===Date.parse(row.timestamp)&&ref.role===row.role&&ref.contentFingerprint===digest(row.text.trim())).map(({contentFingerprint,...ref})=>ref);
      const first=sourceIdentities[0];
      return {externalId:first?.externalId||`stmem:${memoryId}:${row.message_seq}`,conversationId:first?.conversationId||memoryId,timestamp:row.timestamp,role:row.role,content:row.text,...(first?.metadata?{metadata:first.metadata}:{}),sourceIdentities};
    })};
  }
  finally{store.close();}
}
function syncTurns(memoryId,input) {
  safeId(input.session);
  if(!Array.isArray(input.turns)||input.turns.length>100)throw new Error('Invalid sync batch');
  // Validate the whole batch before the first write. Partial completion can be
  // retried through the same stable IDs; complete owns the import outbox.
  for(const turn of input.turns){
    safeId(turn.requestId);
    if(!Array.isArray(turn.rows)||turn.rows.length!==2||turn.rows[0].role!=='user'||turn.rows[1].role!=='assistant')throw new Error('Sync requires complete text pairs');
    for(const row of turn.rows)if(typeof row.content!=='string'||!row.content.trim()||typeof row.timestamp!=='string'||!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/u.test(row.timestamp)||!Number.isFinite(Date.parse(row.timestamp)))throw new Error('Invalid sync message');
  }
  let imported=0,replayed=0;
  for(const turn of input.turns){
    const value={...turn,session:input.session,host:'adapter-sync',userFingerprint:digest(turn.rows)};
    if(!fs.existsSync(receiptPath(memoryId,value)))prepare(memoryId,value);
    const result=complete(memoryId,value);result.replay?replayed++:imported++;
  }
  return {imported,replayed,cursor:input.cursor??null,mining:'manual'};
}
module.exports = { memoryBlock, applySettings, register, prepare, complete, fail, status, retryPending, normalizeSettings, exportConversation, syncTurns, replay, release };
