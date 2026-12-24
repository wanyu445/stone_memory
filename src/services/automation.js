'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { CONFIG_PATH, getMemoryRuntimeConfig } = require('../config');
const { listMemoryIds, resolveMemoryIdentity } = require('./memory-identity');
const { watcherActions, watcherEnabled, developerWatcherEnabled } = require('./watcher-runtime');
const { processCommand } = require('../lib/process-identity');
const { startManagedProcess } = require('./managed-local-process');
const { withFileLockSync } = require('../lib/file-lock');
const { writeJson } = require('./memory-setup');

const root = path.dirname(CONFIG_PATH);
const pidFile = path.join(root, 'watcher.pid');
const allowed = ['archive','miner','compression','dream'];
const fail = code => { throw Object.assign(new Error(code), {code}); };
function json(file) {
  if (!fs.lstatSync(file).isFile()) fail('AUTOMATION_INVALID');
  const value = JSON.parse(fs.readFileSync(file,'utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('AUTOMATION_INVALID');
  return value;
}
function registry() {
  if (!fs.existsSync(root)) return {};
  if (!fs.lstatSync(root).isDirectory()) fail('AUTOMATION_INVALID');
  try { return json(CONFIG_PATH); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
}
function resolve(id, cfg) {
  if (!/^[a-zA-Z0-9_.:-]+$/.test(id) || id==='.' || id==='..' || !listMemoryIds(cfg).includes(id)) fail('AUTOMATION_UNKNOWN');
  const ctx = resolveMemoryIdentity(cfg, root, id);
  if (ctx.memoryId !== id) fail('AUTOMATION_UNKNOWN');
  const entry = getMemoryRuntimeConfig(id, cfg);
  if (ctx.layout !== 'memory-v1') return {ctx,entry,readOnly:true};
  for (const dir of [path.join(root,'memories'),ctx.root]) if (!fs.lstatSync(dir).isDirectory()) fail('AUTOMATION_INVALID');
  const memory = json(path.join(ctx.root,'memory.json'));
  const file = path.join(ctx.root,'watcher.json');
  const watcher = json(file);
  if (memory.memoryId !== id || !watcher.modules || typeof watcher.modules !== 'object' || Array.isArray(watcher.modules)) fail('AUTOMATION_INVALID');
  entry.watcherEnabled = watcher.enabled;
  entry.watcherModules = watcher.modules;
  const readOnly = !ctx.bindingConfig?.bindings?.length && !(memory.ai && memory.user && memory.purpose);
  return {ctx,entry,readOnly,file,watcher};
}
function supervisorPid() {
  try {
    if (!fs.lstatSync(pidFile).isFile()) return null;
    const pid = Number(fs.readFileSync(pidFile,'utf8'));
    const owner = json(path.join(root,'.watcher-supervisor.lock','owner.json'));
    if (owner.pid !== pid) return null;
    return /(?:^|[\\/\s])watcher-supervisor\.js"?(?:\s|$)/.test(processCommand(pid)) ? pid : null;
  } catch { return null; }
}
function worker(id,cfg,supervised) {
  const {ctx,entry,readOnly} = resolve(id,cfg);
  const enabled = watcherEnabled(entry);
  const actions = watcherActions(entry);
  const modules = {archive:actions.sync,miner:actions.mine,compression:actions.compact,dream:actions.dream};
  let state;
  try { state = json(path.join(ctx.root,'watcher-state.json')); } catch { state = {}; }
  // 防止遗留 PID、其他库的 worker、已经退出的进程被报告为运行中。
  const command = state.threadId === id && state.pid ? processCommand(state.pid).replace(/"/g,'') : '';
  const args = command.split(/\s+/);
  const running = /[\\/]watcher\.js\s/.test(command) && args.includes('--thread') && args[args.indexOf('--thread')+1] === id;
  let status;
  if (running) status = !enabled || state.status==='stopping' ? 'stopping' : 'running';
  else if (state.pid) status = 'stale';
  else if (!enabled) status = 'disabled';
  else if (!supervised) status = 'stopped';
  else status = ['error','exited'].includes(state.status) ? 'error' : 'starting';
  return {memoryId:id,label:typeof entry.label==='string' && entry.label || id,enabled,running,status,modules,readOnly};
}
function overview(id) {
  const cfg=registry(),running=!!supervisorPid();
  if (id !== undefined) return worker(id,cfg,running);
  return {supervisor:{running},workers:listMemoryIds(cfg).map(key=>worker(key,cfg,running))};
}
function change(id,module,enabled,apply=false) {
  if (!allowed.includes(module) || typeof enabled!=='boolean') fail('AUTOMATION_INPUT');
  function edit() {
    const {entry,readOnly,watcher,file}=resolve(id,registry());
    if (readOnly) fail('AUTOMATION_READ_ONLY');
    watcher.modules[module]=enabled;
    // 任一内置模块或开发者插件都可独立要求 worker。
    watcher.enabled=Object.values(watcherActions(entry)).some(Boolean)||developerWatcherEnabled(entry);
    if (apply) writeJson(file,{...watcher,updatedAt:new Date().toISOString()});
    return {applied:apply,memoryId:id};
  }
  if (!apply) return edit();
  const {ctx,readOnly}=resolve(id,registry());
  if (readOnly) fail('AUTOMATION_READ_ONLY');
  return withFileLockSync(path.join(ctx.root,'.automation-write.lock'),edit);
}
// 独立的服务命令；配置操作和所有 GET 都不能启动进程。实际 worker 始终由唯一 supervisor 管理。
function ensureSupervisor({start=startManagedProcess}={}) {
  const cfg=registry();
  if (supervisorPid() || !listMemoryIds(cfg).some(id=>watcherEnabled(resolve(id,cfg).entry))) return {supervisorStarted:false};
  const script=path.resolve(__dirname,'../../scripts/watcher-supervisor.js');
  try {
    // supervisor 自己写 PID 和日志，启动前拒绝跟随同名链接（包括悬空链接）。
    for (const [name,kind] of [['watcher.pid','isFile'],['.watcher-supervisor.lock','isDirectory'],['logs','isDirectory'],['logs/watcher.log','isFile']]) {
      const stat=fs.lstatSync(path.join(root,name),{throwIfNoEntry:false});
      if (stat && !stat[kind]()) return {startFailed:true};
    }
    const env={...process.env,STMEM_SUPERVISOR_SELF_HEAL:process.platform==='win32'?'1':'0'};
    const result=start({script,pidFile,marker:'watcher-supervisor.js',env});
    const deadline=Date.now()+3500;
    const signal=new Int32Array(new SharedArrayBuffer(4));
    do {
      const pid=supervisorPid();
      if (pid) return {supervisorStarted:result.started && result.pid===pid};
      Atomics.wait(signal,0,0,50);
    } while (Date.now()<deadline);
  } catch { /* 期望配置已经落盘；调用方区分启动失败和配置失败。 */ }
  return {startFailed:true};
}
module.exports={overview,change,ensureSupervisor,allowed};
