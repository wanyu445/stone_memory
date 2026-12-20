'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash,randomUUID } = require('node:crypto');
const { getMemoryContext } = require('../config');
const { openDatabase,openReadDatabase } = require('../storage/database');
const { resolveDatabasePath } = require('../storage/database-location');
const { assertNoSymlinkInPath } = require('../security/local-data-permissions');
const summaries = require('./summary-revision');

function readConfig(file) {
  assertNoSymlinkInPath(file);
  let config;
  try { config = JSON.parse(fs.readFileSync(file,'utf8')); }
  catch (err) { if (err.code === 'ENOENT') return {}; throw Error('无法读取锚点配置'); }
  for (const obj of [config,config?.retain ?? {},config?.eventAnchors ?? {}]) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw Error('锚点配置格式错误');
  }
  return config;
}
function anchorState(memoryId,id,config) {
  const event = Object.hasOwn(config.eventAnchors || {},id) ? config.eventAnchors[id] : null;
  const retain = Object.hasOwn(config.retain || {},id) ? config.retain[id] : null;
  const active = retain && retain.anchor !== false ? retain : null;
  return {
    anchorRevision:createHash('sha256').update(JSON.stringify([memoryId,id,event,retain])).digest('hex'),
    retainRange:active?.startUtc && active?.endUtc && !active.messageIds ? {startUtc:active.startUtc,endUtc:active.endUtc} : null,
    retainIds:Array.isArray(active?.messageIds) ? active.messageIds : [],
  };
}
function pin(memoryId,input,apply) {
  const {id,type,enabled,messageIds,revision,anchorRevision} = input;
  if (typeof id !== 'string' || !id.trim() || !['event','retain'].includes(type) || typeof enabled !== 'boolean') throw Error('锚点参数无效');
  const dir = path.join(getMemoryContext(memoryId).root,'memory');
  const file = path.join(dir,'retain-config.json');
  const dbFile = resolveDatabasePath(dir);
  for (const suffix of ['', '-wal', '-shm']) assertNoSymlinkInPath(dbFile + suffix);
  const db = apply ? openDatabase(dir) : openReadDatabase(dir);
  const conflict = {memoryId,saved:[],failed:[id],dates:[]};
  if (!db) return conflict;
  function run() {
    const row = db.prepare(`SELECT ${summaries.fields} FROM feelings WHERE thread_id=? AND id=?`).get(memoryId,id);
    const config = readConfig(file);
    if (!row || revision !== summaries.revision(memoryId,row) || anchorRevision !== anchorState(memoryId,id,config).anchorRevision) return conflict;
    const key = type === 'event' ? 'eventAnchors' : 'retain';
    const entry = {anchor:true,_date:row.source_date};
    if (enabled && type === 'retain') {
      if (!Array.isArray(messageIds) || !messageIds.length || messageIds.some(value=>typeof value !== 'string' || !value)) return conflict;
      const ids = [...new Set(messageIds)];
      const found = db.prepare('SELECT message_id FROM messages WHERE thread_id=? AND message_id IN (SELECT value FROM json_each(?)) ORDER BY source_date,timestamp,message_seq,message_id').pluck().all(memoryId,JSON.stringify(ids));
      if (found.length !== ids.length) return conflict;
      entry.messageIds = found;
    }
    if (!apply) return {memoryId,valid:[id],failed:[],dates:[row.source_date],applied:false};
    config[key] = {...config[key],[id]:entry};
    if (!enabled) delete config[key][id];
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    const tmp = `${file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmp,JSON.stringify(config,null,2),{mode:0o600,flag:'wx'});
      fs.renameSync(tmp,file);
    } finally { fs.rmSync(tmp,{force:true}); }
    return {memoryId,saved:[id],failed:[],dates:[row.source_date]};
  }
  try {
    const result = apply ? db.transaction(run).immediate() : db.transaction(run)();
    return !apply && result.failed.length ? {memoryId,valid:[],failed:[id],dates:[],applied:false} : result;
  } finally { db.close(); }
}
module.exports = {readConfig,anchorState,pin};
