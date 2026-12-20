"use strict";

const path = require('node:path');
const { openReadDatabase } = require('../../storage/database');
const { resolveDatabasePath } = require('../../storage/database-location');
const { assertNoSymlinkInPath } = require('../../security/local-data-permissions');
const { loadRetainResolutionContext,resolveRetainWindow } = require('../../services/thread-rebuilder');
const { readConfig,anchorState } = require('../../services/summary-pin');

const summaries = require('../../services/summary-revision');
const pageSize = 20;
const sections = {
  featureIndex: { table:'features', key:'id', sort:['id'], fields:'id,source_date,category,content,importance', search:[] },
  conversations: { table:'messages', key:'message_id', sort:['timestamp','message_seq','message_id'],
    fields:'message_id,message_seq,source_date,timestamp,role,text', search:['text'] },
  summaries: { table:'feelings', key:'id', sort:["COALESCE(event_time,'')",'order_key','id'],
    fields:summaries.fields,
    search:['content','coarse_summary','coarse_terms'] },
  features: { table:'features', key:'id', sort:['id'],
    fields:'id,source_date,category,content,importance', search:['content'] },
};

function calendar(db, memoryId, anchors) {
  const days = [], facetCounts = {}, anchorCounts = {event:0,retain:0,total:0};
  if (db) {
    days.push(...db.prepare(`SELECT source_date date, SUM(c) conversations, SUM(s) summaries, SUM(f) features,
        MAX(score) importance
      FROM (
        SELECT source_date, COUNT(*) c, 0 s, 0 f, 0 score
          FROM messages WHERE thread_id=? GROUP BY source_date
        UNION ALL SELECT source_date,0,COUNT(*),0,MAX(importance)
          FROM feelings WHERE thread_id=? GROUP BY source_date
        UNION ALL SELECT source_date,0,0,COUNT(*),0
          FROM features WHERE thread_id=? GROUP BY source_date
      ) WHERE source_date IS NOT NULL AND source_date<>'' GROUP BY source_date ORDER BY source_date`)
      .all(memoryId,memoryId,memoryId));
    for (const {category,n} of db.prepare('SELECT category,COUNT(*) n FROM features WHERE thread_id=? GROUP BY category').all(memoryId)) {
      facetCounts[category] = n;
    }
    const ids = [...new Set([...anchors.event,...anchors.retain])];
    if (ids.length) {
      for (const {id} of db.prepare('SELECT id FROM feelings WHERE thread_id=? AND id IN (SELECT value FROM json_each(?))').all(memoryId,JSON.stringify(ids))) {
        anchorCounts.total++;
        if (anchors.event.has(id)) anchorCounts.event++;
        if (anchors.retain.has(id)) anchorCounts.retain++;
      }
    }
  }
  return {memoryId,days,timezone:'Asia/Shanghai',facetCounts,anchorCounts};
}

function list(db, memoryId, q, anchors) {
  const selection = q.kind === 'summarySelection';
  const retained = q.kind === 'retained';
  const kind = retained ? 'conversations' : selection ? 'summaries' : q.kind;
  const {date,month,search,focusId,order} = q;
  if (kind === 'featureIndex') {
    if (!db) return {memoryId,rows:[]};
    return {memoryId,rows:db.prepare('SELECT id,source_date,category,content,importance FROM features WHERE thread_id=? ORDER BY source_date,id').all(memoryId)};
  }
  const {table,key,sort,fields,search:columns} = sections[kind];
  const where = ['thread_id=?'], args = [memoryId];
  function filter(expression, ...values) { where.push(expression); args.push(...values); }
  let expected = 0;
  if (retained) {
    if (!q.id || !db?.prepare('SELECT 1 FROM feelings WHERE thread_id=? AND id=?').get(memoryId,q.id)) throw Error('摘要不存在');
    const entry = anchors.retain.has(q.id) && anchors.config.retain[q.id];
    if (!entry) filter('0');
    else if (Object.hasOwn(entry,'messageIds')) {
      if (!Array.isArray(entry.messageIds)) throw Error('原文锚点格式错误');
      expected = new Set(entry.messageIds).size;
      filter('message_id IN (SELECT value FROM json_each(?))',JSON.stringify(entry.messageIds));
    } else {
      let window = entry;
      if (!entry.startUtc || !entry.endUtc) {
        const ctx = loadRetainResolutionContext(anchors.dir,memoryId);
        window = resolveRetainWindow(ctx.feelings.find(f=>f.id===q.id),ctx.feelings,ctx.messages,anchors.config.retain);
      }
      if (window) filter('julianday(timestamp)>=julianday(?) AND julianday(timestamp)<julianday(?)',window.startUtc,window.endUtc);
      else filter('0');
    }
  }
  if (search) filter(`(${columns.map(col => `instr(lower(${col}),lower(?))>0`).join(' OR ')})`, ...columns.map(() => search));
  if (kind === 'conversations' && q.role) filter('role=?',q.role);
  if (kind === 'features' && q.facet) filter('category=?',q.facet);
  if (kind === 'summaries') {
    if (q.score) filter('importance=?',q.score);
    if (q.state === 'hidden') filter("summary_mode='hidden'");
    if (q.state === 'event' || q.state === 'retain') {
      filter('id IN (SELECT value FROM json_each(?))',JSON.stringify([...anchors[q.state]]));
    } else if (q.anchorsOnly === '1') {
      filter('id IN (SELECT value FROM json_each(?))',JSON.stringify([...anchors.event,...anchors.retain]));
    }
  }
  const source = () => `FROM ${table} WHERE ${where.join(' AND ')}`;
  const extra = {};
  if (!selection && (kind === 'summaries' || kind === 'conversations') && search) {
    const count = kind === 'conversations' ? 'count' : 'summaries';
    extra.matchedDays = db ? db.prepare(`SELECT source_date date,COUNT(*) ${count} ${source()} GROUP BY source_date ORDER BY source_date`).all(...args) : [];
  }
  if (date) filter('source_date=?',date);
  if (month) filter('substr(source_date,1,7)=?',month);
  const direction = order === 'asc' || (!order && date) ? 'ASC' : 'DESC';
  const ordering = ['source_date',...sort].map(col => `${col} ${direction}`).join(',');
  if (selection) {
    const rows = [];
    if (db) for (const row of db.prepare(`SELECT ${fields} ${source()} ORDER BY ${ordering}`).iterate(...args)) {
      rows.push({id:row.id, revision:summaries.revision(memoryId,row)});
    }
    return {memoryId,rows};
  }
  const total = db ? db.prepare(`SELECT COUNT(*) n ${source()}`).get(...args).n : 0;
  if (retained) extra.missing = Math.max(0,expected-total);
  const totalPages = Math.max(1,Math.ceil(total/pageSize));
  let page = Math.min(totalPages,Math.max(1,Math.trunc(Number(q.page)) || 1));
  let focusMissing = Boolean(focusId);
  if (focusId && total) {
    // Rank within the identical filtered order, including the stable key for ties.
    const hit = db.prepare(`SELECT pos FROM (SELECT ${key}, ROW_NUMBER() OVER (ORDER BY ${ordering}) pos ${source()}) WHERE ${key}=?`).get(...args,focusId);
    if (hit) { page = Math.ceil(hit.pos/pageSize); focusMissing = false; }
  }
  const rows = total ? db.prepare(`SELECT ${fields} ${source()} ORDER BY ${ordering} LIMIT ? OFFSET ?`).all(...args,pageSize,(page-1)*pageSize) : [];
  if (kind === 'summaries') for (const row of rows) {
    Object.assign(row,anchorState(memoryId,row.id,anchors.config));
    row.revision = summaries.revision(memoryId,row);
    row.eventAnchor = anchors.event.has(row.id);
    row.retainAnchor = anchors.retain.has(row.id);
  }
  return {memoryId,page,pageSize,total,totalPages,rows,focusMissing,...extra};
}

module.exports = function reader({memoryId,root}, params) {
  let q = Object.fromEntries(params);
  if (q.kind === 'retained') q = {kind:q.kind,id:q.id,page:q.page,order:'asc'};
  if (!['calendar','featureIndex','summarySelection','retained'].includes(q.kind) && !Object.hasOwn(sections,q.kind)) throw new Error('无效的阅读类型');
  if (q.date && !/^\d{4}-\d{2}-\d{2}$/.test(q.date)) throw new Error('无效的日期');
  if (q.month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(q.month)) throw new Error('无效的月份');
  const dir = path.join(root,'memory');
  const file = path.join(dir,'retain-config.json');
  const dbPath = resolveDatabasePath(dir);
  try {
    assertNoSymlinkInPath(file);
    for (const suffix of ['', '-wal', '-shm']) assertNoSymlinkInPath(dbPath + suffix);
  } catch { throw new Error('记忆体存储路径不安全'); }
  const config = ['calendar','summaries','summarySelection','retained'].includes(q.kind) ? readConfig(file) : {};
  const anchors = {dir,config,event:new Set(Object.keys(config.eventAnchors || {})),retain:new Set(Object.keys(config.retain || {}).filter(id=>config.retain[id]?.anchor !== false))};
  const db = openReadDatabase(dir);
  const read = () => q.kind === 'calendar' ? calendar(db,memoryId,anchors) : list(db,memoryId,q,anchors);
  // Count, position and page must share one snapshot during concurrent ingestion.
  try { return db ? db.transaction(read)() : read(); }
  finally { db?.close(); }
};
