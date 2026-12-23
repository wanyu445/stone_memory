'use strict';
const path = require('node:path');
const { createHash } = require('node:crypto');
const { getMemoryContext } = require('../config');
const { openDatabase, openReadDatabase } = require('../storage/database');
const { resolveDatabasePath } = require('../storage/database-location');
const { assertNoSymlinkInPath } = require('../security/local-data-permissions');

const fields = 'id,source_date,event_time,content,importance,summary_mode,coarse_summary,coarse_terms,source,updated_at';
function revision(memoryId, row) {
  return createHash('sha256').update(JSON.stringify([memoryId,row.id,row.source_date,row.event_time,row.content,
    row.importance,row.summary_mode,row.coarse_summary,row.coarse_terms,row.source,row.updated_at])).digest('hex');
}

function revise(memoryId, items, apply) {
  if (!Array.isArray(items) || !items.length) throw Error('请提供摘要列表');
  const ids = new Set();
  for (const item of items) {
    if (typeof item?.id !== 'string' || !item.id.trim() || ids.has(item.id)) throw Error('摘要 ID 缺失或重复');
    ids.add(item.id);
  }
  const dir = path.join(getMemoryContext(memoryId).root,'memory');
  const file = resolveDatabasePath(dir);
  for (const suffix of ['', '-wal', '-shm']) assertNoSymlinkInPath(file + suffix);
  const db = apply ? openDatabase(dir) : openReadDatabase(dir);
  const saved = [], failed = [], dates = new Set();
  function run() {
    const hasMode = db.pragma('table_info(feelings)').some(c => c.name === 'restore_mode');
    const find = db.prepare(`SELECT ${fields},${hasMode ? 'restore_mode' : 'NULL AS restore_mode'} FROM feelings WHERE thread_id=? AND id=?`);
    let update;
    for (const {id,revision:expected,action,text,importance} of items) {
      const row = find.get(memoryId,id);
      const important = Number.isInteger(importance) && importance >= 1 && importance <= 5;
      const hasImportance = importance !== undefined;
      if (!row || expected !== revision(memoryId,row) || !['edit','hide','restore','importance'].includes(action) ||
          (action === 'edit' && (typeof text !== 'string' || !text.trim() || text.includes('\0'))) ||
          (action === 'importance' && !important) ||
          (hasImportance && (!important || !['edit','importance'].includes(action)))) {
        failed.push(id); continue;
      }
      let mode = row.summary_mode, restore = row.restore_mode;
      if (action === 'edit') {
        row.content = text.trim(); row.source = 'manual';
        mode = mode === 'hidden' ? 'hidden' : 'daily'; restore = null;
        if (hasImportance) row.importance = importance;
      } else if (action === 'importance') {
        row.importance = importance; row.source = 'manual';
      } else if (action === 'hide' && mode !== 'hidden') {
        restore = mode; mode = 'hidden';
      } else if (action === 'restore' && mode === 'hidden') {
        mode = row.source === 'manual' ? 'daily' : restore || (row.coarse_summary ? 'coarse' : 'daily');
        restore = null;
      }
      if (apply) {
        // 仅首笔有效 CLI 写入扩展可空字段；旧库 GET、校验与冲突均不迁移。
        if (!update) {
          if (!hasMode) db.exec("ALTER TABLE feelings ADD COLUMN restore_mode TEXT CHECK(restore_mode IN ('daily','coarse'))");
          update = db.prepare(`UPDATE feelings SET content=?,source=?,summary_mode=?,restore_mode=?,importance=?,updated_at=? WHERE thread_id=? AND id=?`);
        }
        const stamp = new Date(Math.max(Date.now(), (Date.parse(row.updated_at) || 0) + 1)).toISOString();
        update.run(row.content,row.source,mode,restore,row.importance,stamp,memoryId,id);
      }
      saved.push(id); dates.add(row.source_date);
    }
  }
  try {
    if (!db) failed.push(...ids);
    else if (apply) db.transaction(run).immediate();
    else db.transaction(run)();
    return apply ? {memoryId,saved,failed,dates:[...dates]} : {memoryId,valid:saved,failed,dates:[...dates],applied:false};
  } finally { db?.close(); }
}
module.exports = { fields, revision, revise };
