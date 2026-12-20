'use strict';
const crypto = require('node:crypto');
const path = require('node:path');
const {getMemoryContext, getMemoryRuntimeConfig, loadConfig} = require('../config');
const {openReadDatabase, openDatabase} = require('../storage/database');
const {MemoryStore} = require('../storage/memory-store');
const {watcherActions, watcherEnabled} = require('./watcher-runtime');
const {isInjectedMemoryBlock} = require('../lib/system-injection');
const {assertNoSymlinkInPath} = require('../security/local-data-permissions');
const {acquireProcessLock} = require('../lib/process-lock');
const {archiveFingerprint} = require('./mining-state');

const DAY = 86400000;
const iso = ms => new Date(ms).toISOString();
const localDate = ms => iso(ms + 8*3600000).slice(0,10);
const digest = data => crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
const validTime = time => typeof time==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
function boundary(now,time) {
  const today = Date.parse(`${localDate(now)}T${time}:00+08:00`);
  return today > now ? today-DAY : today;
}
function context(id) {
  const ctx = getMemoryContext(id);
  const cfg = getMemoryRuntimeConfig(id);
  const memoryDir = path.join(ctx.root,'memory');
  assertNoSymlinkInPath(memoryDir);
  return {id, memoryDir, cfg, enabled:watcherEnabled(cfg) && watcherActions(cfg).mine};
}
// The nullable column travels with the existing per-memory backup/restore row.
// Only a validated write or the first enabled CLI tick may initialize it.
function hasColumn(db) {
  return !!db?.prepare("SELECT 1 FROM pragma_table_info('threads') WHERE name='mining_schedule'").get();
}
function load(db,id) {
  const raw = hasColumn(db) && db.prepare('SELECT mining_schedule FROM threads WHERE id=?').get(id)?.mining_schedule;
  if (!raw) return {time:'04:00',cursor:null,lastRun:null,seen:{},late:[]};
  const state = JSON.parse(raw);
  if (!validTime(state.time) || (state.cursor && !Number.isFinite(Date.parse(state.cursor)))) throw Error('INVALID_SCHEDULE');
  return state;
}
function save(db,id,state,now) {
  if (!hasColumn(db)) db.exec('ALTER TABLE threads ADD COLUMN mining_schedule TEXT');
  const at=iso(now);
  db.prepare(`INSERT INTO threads(id,created_at,updated_at,mining_schedule) VALUES(?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET mining_schedule=excluded.mining_schedule`).run(id,at,at,JSON.stringify(state));
}
function view(ctx,state,now) {
  const {id:memoryId,enabled}=ctx;
  const latest=boundary(now,state.time);
  const cursor=state.cursor ? Date.parse(state.cursor) : latest;
  const first=boundary(cursor,state.time)+DAY;
  const pendingDays=Math.max(0,Math.floor((latest-first)/DAY)+1);
  const needsConfirmation=pendingDays>3 && !(Date.parse(state.confirmedThrough)>=first);
  const version=digest([memoryId,enabled,state,latest]);
  return {memoryId,enabled,initialized:!!state.cursor,time:state.time,timezone:'Asia/Shanghai',version,
    nextRunAt:enabled&&!needsConfirmation?iso(Math.max(first,latest+DAY)):null,
    pendingDays,needsConfirmation,lastRun:state.lastRun,lateDates:[...new Set(state.late.map(row=>row.date))].sort()};
}
function readSchedule(id,now=Date.now()) {
  const ctx=context(id), db=openReadDatabase(ctx.memoryDir);
  try {return view(ctx,load(db,id),now)} finally {db?.close()}
}
// message_seq is global AUTOINCREMENT, not a contiguous per-binding sequence.
// The observed frontier is only used to classify late arrivals. A future event
// can have a smaller seq than the last processed row; always use [cursor,end)
// for event eligibility, never use a single max(seq) as the publish cursor.
const sourceKey = row => JSON.stringify([row.binding_id,row.source]);
function initialize(db,ctx,state,now) {
  if(state.cursor || !ctx.enabled)return;
  state.cursor=iso(boundary(now,state.time));
  const sources=db.prepare(`SELECT binding_id,source,MAX(message_seq) seq FROM messages
    WHERE thread_id=? GROUP BY binding_id,source`).all(ctx.id);
  state.seen=Object.fromEntries(sources.map(row=>[sourceKey(row),row.seq]));
}
function changeSchedule(id,input,apply=false,now=Date.now()) {
  const invalid={status:422,error:'时间或操作无效'};
  if (!input || !['set','confirm'].includes(input.action) || typeof input.version!=='string' ||
      (input.action==='set'&&!validTime(input.time)) || Object.keys(input).some(k=>!['action','version',...(input.action==='set'?['time']:[])].includes(k)))return invalid;
  const conflict={status:409,error:'计划已变化，请重新读取'};
  const before=readSchedule(id,now);
  if (before.version!==input.version)return conflict;
  if (input.action==='confirm'&&(!before.needsConfirmation||!before.enabled))return invalid;
  if (!apply)return {...before,valid:true,applied:false};
  const ctx=context(id),db=openDatabase(ctx.memoryDir);
  try {
    return db.transaction(()=>{
      const state=load(db,id);
      if (view(ctx,state,now).version!==input.version)return conflict;
      if(input.action==='confirm')state.confirmedThrough=iso(boundary(now,state.time));
      else if(state.time!==input.time){
        state.time=input.time;
        delete state.confirmedThrough;
      }
      initialize(db,ctx,state,now);
      save(db,id,state,now);
      return view(ctx,state,now);
    }).immediate();
  } finally {db.close()}
}
function manualBaseline(day) {
  if(day?.archive_fingerprint?.startsWith('schedule:'))return JSON.parse(day.chunk_report)[0].manual;
  if(!['completed','completed_empty'].includes(day?.status))return null;
  const {message_count,archive_fingerprint,completed_at,status}=day;
  return {message_count,archive_fingerprint,completed_at,status};
}
function coverage(store,date) {
  const day=manualBaseline(store.getDayState(date));
  const targeted=store.db.prepare(`SELECT instruction,status,id FROM mining_jobs WHERE thread_id=? AND source_date=?
    AND mode='targeted' AND status IN ('queued','running','completed') ORDER BY id`).all(store.threadId,date);
  if(targeted.some(job=>job.status!=='completed'))throw Error('MANUAL_BUSY');
  const timestamps=new Set();
  for(const job of targeted){
    let payload;
    try {payload=JSON.parse(job.instruction)?.payload} catch {}
    for(const stamp of payload?.timestamps||[])timestamps.add(stamp);
  }
  // A day may have acquired later messages while manual generation ran.
  // Prove the original inputs by count + ordered fingerprint before exclusion.
  let through=0;
  if(['completed','completed_empty'].includes(day?.status)){
    const original=store.db.prepare(`SELECT message_seq,timestamp,role AS type,text FROM messages WHERE thread_id=?
      AND source_date=? ORDER BY message_seq LIMIT ?`).all(store.threadId,date,day.message_count);
    through=original.at(-1)?.message_seq||0;
    original.sort((a,b)=>a.timestamp.localeCompare(b.timestamp)||a.message_seq-b.message_seq);
    if(!day.archive_fingerprint||archiveFingerprint(original)!==day.archive_fingerprint)through=null;
  }
  return row=>timestamps.has(row.timestamp) || (through===null ? row.created_at<=day.completed_at : row.message_seq<=through);
}
function planWindow(store,state,end) {
  const start=Date.parse(state.cursor), id=store.threadId;
  const seen={...state.seen},late=[...state.late],days=new Map(),covered=new Map();
  const handled=row=>{
    if(!covered.has(row.date))covered.set(row.date,coverage(store,row.date));
    return covered.get(row.date)(row);
  };
  const incoming=store.db.prepare(`SELECT message_seq,binding_id,source,source_date AS date,timestamp,created_at
    FROM messages WHERE thread_id=? AND message_seq>? ORDER BY message_seq`).all(id,Math.max(0,...Object.values(seen)));
  for(const row of incoming){
    const key=sourceKey(row);
    if(row.message_seq<=(seen[key]||0))continue;
    seen[key]=row.message_seq;
    if(Date.parse(row.timestamp)<start)late.push({date:row.date,seq:row.message_seq});
  }
  const lookup=store.db.prepare('SELECT message_seq,timestamp,created_at,source_date AS date FROM messages WHERE thread_id=? AND message_seq=?');
  const remaining=late.filter(item=>{const row=lookup.get(id,item.seq);return row&&!handled(row)});
  const rows=store.db.prepare(`SELECT message_seq,message_id,timestamp,role AS type,text,source_date AS date,created_at,source,binding_id
    FROM messages WHERE thread_id=? AND source_date BETWEEN ? AND ? ORDER BY timestamp,message_seq`)
    .all(id,localDate(start),localDate(end-1));
  for(const row of rows){
    const at=Date.parse(row.timestamp);
    if(!Number.isFinite(at)||at<start||at>=end||isInjectedMemoryBlock(row.text)||handled(row))continue;
    const date=localDate(at);
    if(!days.has(date))days.set(date,[]);
    days.get(date).push({...row,sourceDate:date});
  }
  return {days,seen,late:remaining,signature:digest([...days])};
}

async function generateDay(ctx,date,messages) {
  const {MemoryMiner}=require('./memory-miner');
  const {resolveMiningApiCredentials}=require('./mining-engine-config');
  const {cfg,id,memoryDir}=ctx;
  const deepseekConfig=cfg.minerMode==='api' ? {...resolveMiningApiCredentials({config:loadConfig(),threadId:id,provider:cfg.apiProvider}),apiProfile:'optimized'} : {};
  const miner=new MemoryMiner({memoryDir,threadId:id,deepseekConfig,allowSubagentFallback:false,
    personaConfig:{...cfg,aiName:cfg.ai,userName:cfg.user}});
  try {
    await miner._generatePendingDay(date,messages,{},null,{cachePrefix:'schedule-'});
    if(!miner.channelState.has(`feeling:${date}`)||!miner.channelState.has(`feature:${date}`))throw Error('INCOMPLETE');
    return {feelings:miner.pendingFeelings,features:miner.pendingFeatures,
      clear:()=>miner._clearChunkCacheLabels(date,['schedule-feelings','schedule-features'])};
  } finally {miner.store.close()}
}
function publish(store,date,output,inputs,now) {
  const unique=(existing,items)=>{
    const keys=new Set(existing.map(item=>item.content.trim()));
    return items.filter(item=>{
      const key=item.content.trim();
      if(keys.has(key))return false;
      keys.add(key);return true;
    });
  };
  const feelings=unique(store.listFeelings({date}),output.feelings);
  const features=unique(store.listFeatures({date}),output.features);
  const prior=store.getDayState(date);
  const result=store._writeDay(date,{source:'auto',replace:false,feelings,features,miningJobId:null});
  const feelingCount=result.feelings.length,featureCount=result.features.length;
  // Mark ordinary manual generation as already completed, without conflating
  // a partial natural day with a full-day archive snapshot. Keep any earlier
  // manual coverage so the next window cannot regenerate those messages.
  store.setDayState(date,{
    status:feelingCount||featureCount?'completed':'completed_empty',feelingCount,featureCount,
    messageCount:(prior?.message_count||0)+inputs.length,completedAt:iso(now),updatedAt:iso(now),
    archiveFingerprint:'schedule:'+digest([prior?.archive_fingerprint,archiveFingerprint(inputs)]),
    errorCode:null,errorMessage:null,nextRetryAt:null,failedAt:null,
    chunkReport:[{status:'scheduled',manual:manualBaseline(prior)}]
  });
  return feelings.length;
}
// Never hold a SQLite transaction over a model call. Day locks serialize with
// regular manual generation; re-read selections and the version under the write
// transaction to catch targeted jobs, deleted sources and concurrent retiming.
async function runWindow(ctx,store,state,end,now,generate) {
  const {db,threadId:id}=store;
  const locks=[],outputs=new Map();
  const current=()=>digest(load(db,id))===digest(state);
  try {
    const plan=db.transaction(()=>planWindow(store,state,end))();
    for(const date of plan.days.keys()){
      const lock=path.join(ctx.memoryDir,`.mining-lock-${date}`);
      // A plain ownerless directory can be a live legacy manual day lock;
      // respect its 30-minute stale threshold rather than treating it as dead.
      assertNoSymlinkInPath(lock);
      const lease=acquireProcessLock(lock,{marker:'stmem',staleMs:30*60000,waitMs:0});
      if(!lease.acquired)throw Error('MANUAL_BUSY');
      locks.push(lease);
    }
    for(const [date,messages] of plan.days)outputs.set(date,await generate(ctx,date,messages));
    db.transaction(()=>{
      const live=context(id);
      if(!live.enabled||live.memoryDir!==ctx.memoryDir||!current())throw Error('SCHEDULE_CHANGED');
      const final=planWindow(store,state,end);
      if(final.signature!==plan.signature)throw Error('INPUT_CHANGED');
      let count=0;
      for(const [date,output] of outputs)count+=publish(store,date,output,plan.days.get(date),now);
      save(db,id,{...state,cursor:iso(end),seen:final.seen,late:final.late,
        lastRun:{status:'completed',at:iso(now),count}},now);
    }).immediate();
    for(const output of outputs.values())try{output.clear?.()}catch{ /* Already committed. */ }
    return [...outputs.keys()];
  } catch(error){
    db.transaction(()=>{
      if(current())save(db,id,{...state,lastRun:{status:'failed',at:iso(now),count:0}},now);
    }).immediate();
    throw error;
  } finally {
    for(const lease of locks)lease.release();
  }
}
async function tickSchedule(id,{now=Date.now(),generate=generateDay}={}) {
  const ctx=context(id);
  if(!ctx.enabled)return {...readSchedule(id,now),processedDates:[]};
  const lock=path.join(ctx.memoryDir,'.schedule.lock');
  assertNoSymlinkInPath(lock);
  const lease=acquireProcessLock(lock,{marker:'stmem',waitMs:0});
  if(!lease.acquired)throw Error('SCHEDULE_BUSY');
  let store;
  try {
    store=new MemoryStore({threadId:id,memoryDir:ctx.memoryDir});
    const {db}=store,processedDates=new Set();
    db.transaction(()=>{
      const state=load(db,id);
      if(!state.cursor){initialize(db,ctx,state,now);save(db,id,state,now)}
    }).immediate();
    for(let i=0;i<3;i++){
      const state=load(db,id),status=view(ctx,state,now);
      if(!status.pendingDays||status.needsConfirmation||!context(id).enabled)break;
      if(state.lastRun?.status==='failed' && now-Date.parse(state.lastRun.at)<300000)break;
      const end=boundary(Date.parse(state.cursor),state.time)+DAY;
      const dates=await runWindow(ctx,store,state,end,now,generate);
      for(const date of dates)processedDates.add(date);
    }
    return {...readSchedule(id,now),processedDates:[...processedDates]};
  } finally {store?.close();lease.release()}
}
module.exports={readSchedule,changeSchedule,tickSchedule};
