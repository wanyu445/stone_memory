"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { CONFIG_PATH, getMemoryContext, loadConfig } = require("../config");
const { legacyEntries, completedLayout } = require("./memory-identity");
const { openDatabase, openReadDatabase } = require("../storage/database");
const { resolveDatabasePath } = require("../storage/database-location");
const { processMatches } = require("../lib/process-identity");

const DATA_ROOT = path.dirname(CONFIG_PATH);
const DB_TABLES = [
  { name: "threads", key: "id" },
  { name: "messages", key: "thread_id" },
  { name: "conversation_filter_log", key: "thread_id" },
  { name: "conversation_import_batches", key: "thread_id" },
  { name: "mining_day_state", key: "thread_id" },
  { name: "notifications", key: "thread_id" },
  { name: "mining_jobs", key: "thread_id" },
  { name: "feelings", key: "thread_id" },
  { name: "features", key: "thread_id" },
  { name: "term_daily_stats", key: "thread_id" },
  { name: "notebook_topics", key: "thread_id" },
  { name: "notebook_entries", key: "thread_id" },
  { name: "memory_bindings", key: "memory_id" },
  { name: "binding_import_batches", key: "memory_id" },
];
const TABLE_BY_NAME = new Map(DB_TABLES.map(item => [item.name, item]));
const DELETE_ORDER = [
  "notebook_entries", "notebook_topics", "feelings", "features", "binding_import_batches",
  "memory_bindings", "mining_jobs", "messages", "conversation_filter_log",
  "conversation_import_batches", "mining_day_state", "notifications", "term_daily_stats", "threads",
];
const RESTORE_ORDER = [
  "threads", "mining_jobs", "feelings", "features", "notebook_topics", "notebook_entries",
  "memory_bindings", "binding_import_batches", "messages", "conversation_filter_log",
  "conversation_import_batches", "mining_day_state", "notifications", "term_daily_stats",
];

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function privateJson(file, value, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode });
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function configEntries(memoryId, config = loadConfig()) {
  return {
    registry: Object.hasOwn(config.memories || {}, memoryId) ? config.memories[memoryId] : null,
    legacy: legacyEntries(config)
      .filter(([key, value]) => key === memoryId || value.memoryId === memoryId)
      .map(([key, value]) => ({ key, value })),
  };
}

function memoryLabel(context, memoryId) {
  return String(context.memoryConfig?.label || context.registry?.label || context.config?.label || memoryId);
}

function resolveInputPath(value) {
  return value ? path.resolve(String(value)) : null;
}

function isInside(root, target) {
  if (!root || !target) return false;
  const rootPath = path.resolve(root), targetPath = path.resolve(target);
  const relative = path.relative(rootPath, targetPath);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function realPathIfPresent(value) {
  if (!value) return null;
  try { return fs.realpathSync(value); } catch { return path.resolve(value); }
}

function assertSafeParentChain(dataRoot, target) {
  const resolvedRoot = path.resolve(dataRoot);
  const resolved = path.resolve(target);
  const relative = path.relative(resolvedRoot, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("目标不在数据根目录内");
  let current = resolvedRoot;
  const parts = relative ? relative.split(path.sep).filter(Boolean) : [];
  for (let index = 0; index <= parts.length; index++) {
    if (index) current = path.join(current, parts[index - 1]);
    if (!fs.existsSync(current)) break;
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink()) throw new Error("父级路径存在符号链接");
    if (index && !stat.isDirectory()) throw new Error("父级路径不是目录");
  }
}

function inspectInventory(root) {
  const lstat = fs.lstatSync(root);
  if (lstat.isSymbolicLink()) throw new Error(`存在符号链接：${root}`);
  if (!lstat.isDirectory()) throw new Error(`不是目录：${root}`);
  const files = [];
  let bytes = 0;
  function walk(directory, relative) {
    const entries = fs.readdirSync(directory, { withFileTypes: true })
      .sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const absolute = path.join(directory, entry.name);
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      const stat = fs.lstatSync(absolute);
      if (stat.isSymbolicLink()) throw new Error(`存在符号链接：${child}`);
      if (stat.isDirectory()) walk(absolute, child);
      else if (stat.isFile()) {
        files.push({ path: child, size: stat.size, mtimeMs: Math.trunc(stat.mtimeMs) });
        bytes += stat.size;
      } else throw new Error(`存在无法安全删除的文件：${child}`);
    }
  }
  walk(root, "");
  return { root, files, count: files.length, bytes };
}

function tableColumns(db, table) {
  if (!db) return null;
  const exists = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table);
  if (!exists) return null;
  return db.pragma(`table_info(${table})`).map(column => column.name);
}

function readOwnedRows(db, memoryId) {
  const tables = {};
  if (!db) return tables;
  for (const item of DB_TABLES) {
    const columns = tableColumns(db, item.name);
    if (!columns) continue;
    const rows = db.prepare(`SELECT * FROM ${item.name} WHERE ${item.key}=?`).all(memoryId);
    tables[item.name] = { key: item.key, columns, rows };
  }
  return tables;
}

function impactFrom(tables, inventory, moduleInventory, bindingList) {
  const count = table => tables?.[table]?.rows?.length || 0;
  return {
    bindings: bindingList.length,
    bindingRows: count("memory_bindings"),
    messages: count("messages"),
    feelings: count("feelings"),
    features: count("features"),
    notes: count("notebook_entries"),
    notebooks: count("notebook_topics"),
    miningJobs: count("mining_jobs"),
    miningDayStates: count("mining_day_state"),
    termDailyStats: count("term_daily_stats"),
    notifications: count("notifications"),
    conversationFilterLog: count("conversation_filter_log"),
    conversationImportBatches: count("conversation_import_batches"),
    bindingImportBatches: count("binding_import_batches"),
    threads: count("threads"),
    files: inventory?.count || 0,
    bytes: inventory?.bytes || 0,
    moduleDataFiles: moduleInventory?.count || 0,
    moduleDataBytes: moduleInventory?.bytes || 0,
    externalSessions: bindingList.filter(binding => binding.externalThreadId).length,
  };
}

function inspectExternalBindings(context, memoryId, roots) {
  const bindingList = Array.isArray(context.bindingConfig?.bindings) ? context.bindingConfig.bindings : [];
  for (const binding of bindingList) {
    for (const value of [binding.sessionRoot, binding.resolvedThreadFile]) {
      if (!value) continue;
      const resolved = resolveInputPath(value);
      const real = realPathIfPresent(value);
      for (const root of roots) {
        if (!root) continue;
        const realRoot = realPathIfPresent(root);
        if (isInside(root, resolved) || isInside(root, real) || isInside(realRoot, resolved) || isInside(realRoot, real)) {
          throw new Error(`外部会话路径位于记忆体数据目录内（Binding ${binding.id || "unknown"}），拒绝删除以保护会话`);
        }
      }
    }
  }
  return bindingList;
}

function watcherBlocker(context, memoryId, dataRoot, db) {
  const root = context.root;
  const lockDir = path.join(root, ".watcher.lock");
  if (fs.existsSync(lockDir)) {
    let owner = null;
    try { owner = readJson(path.join(lockDir, "owner.json")); } catch {}
    if (!owner || !Number.isSafeInteger(Number(owner.pid)) || Number(owner.pid) < 1) {
      return "检测到不完整的 watcher 锁，无法确认已停止，请先检查";
    }
    if (processMatches(owner.pid, "scripts/watcher.js")) return `Watcher 正在运行（PID ${owner.pid}），请先停止`;
  }
  try {
    const state = readJson(path.join(root, "watcher-state.json"));
    if (state?.pid && processMatches(state.pid, "scripts/watcher.js")) return `Watcher 状态仍为运行中（PID ${state.pid}），请先停止`;
  } catch {}
  const watcher = context.watcherConfig || {};
  const automationEnabled = watcher.enabled === true || Object.values(watcher.modules || {}).some(value => value === true);
  if (automationEnabled) {
    let pid = null;
    try { pid = Number(fs.readFileSync(path.join(dataRoot, "watcher.pid"), "utf8").trim()); } catch {}
    if (Number.isSafeInteger(pid) && pid > 0 && processMatches(pid, "watcher-supervisor.js")) {
      return `Watcher supervisor 正在运行（PID ${pid}）且此记忆体启用了自动化，请先停止自动化`;
    }
  }
  if (db && tableColumns(db, "mining_jobs")) {
    const running = db.prepare("SELECT COUNT(*) AS count FROM mining_jobs WHERE thread_id=? AND status IN ('queued','running','review_pending')").get(memoryId).count;
    const runningDays = tableColumns(db, "mining_day_state")
      ? db.prepare("SELECT COUNT(*) AS count FROM mining_day_state WHERE thread_id=? AND status='running'").get(memoryId).count : 0;
    if (running || runningDays) return `存在运行中的挖掘任务（任务 ${running}，日期状态 ${runningDays}），请先完成或停止`;
  }
  return null;
}

function inspectMemory(memoryId, { db: providedDb, useProvidedDb = false, now = new Date() } = {}) {
  const context = getMemoryContext(memoryId);
  const label = memoryLabel(context, memoryId);
  const config = configEntries(memoryId);
  const emptyInventory = null;
  const base = {
    memoryId, label, context, config,
    allowed: false, reason: null, token: null, recoverable: false,
    impact: impactFrom({}, emptyInventory, null, []),
  };
  if (context.memoryId !== memoryId || (context.memoryConfig?.memoryId && context.memoryConfig.memoryId !== memoryId)) {
    return { ...base, reason: "删除必须使用记忆体本身的编号，不能使用线程别名或不一致的目录" };
  }
  if (!config.registry && !config.legacy.length) return { ...base, reason: "无法核对记忆体注册信息" };
  if (context.layout !== "memory-v1") {
    return { ...base, reason: "旧布局记忆体不支持此删除命令，请先完成布局迁移" };
  }
  if (!completedLayout(context.root)) {
    return { ...base, reason: "布局凭据缺失或不匹配，无法确认 memory-v1 目录" };
  }
  let rootStat;
  try { rootStat = fs.lstatSync(context.root); }
  catch { return { ...base, reason: "记忆体目录不存在" }; }
  if (rootStat.isSymbolicLink()) return { ...base, reason: "记忆体目录是符号链接，拒绝删除" };
  if (!rootStat.isDirectory()) return { ...base, reason: "记忆体目录不是普通目录，拒绝删除" };
  try { assertSafeParentChain(DATA_ROOT, context.root); }
  catch { return { ...base, reason: "记忆体目录的父级存在符号链接或不在数据根目录内，拒绝删除" }; }

  let db = null, closeDb = false, dbError = null;
  if (useProvidedDb) db = providedDb || null;
  else {
    const dbPath = resolveDatabasePath(context.canonicalDir);
    if (fs.existsSync(dbPath)) {
      try { db = openReadDatabase(context.canonicalDir); closeDb = true; }
      catch (error) { dbError = error; }
    }
  }

  try {
    const blockers = [];
    if (dbError) blockers.push("无法读取共享数据库，拒绝删除");
    let inventory, moduleInventory = null, bindingList = [];
    try { inventory = inspectInventory(context.root); }
    catch { blockers.push("记忆体目录包含符号链接或无法安全处理的文件，拒绝删除"); }
    const moduleRoot = path.join(DATA_ROOT, "developer-module-data", memoryId);
    if (fs.existsSync(moduleRoot)) {
      try {
        assertSafeParentChain(DATA_ROOT, moduleRoot);
        moduleInventory = inspectInventory(moduleRoot);
      } catch { blockers.push("开发者模块数据目录包含符号链接或无法安全处理的文件，拒绝删除"); }
    }
    try {
      bindingList = inspectExternalBindings(context, memoryId, [context.root, moduleRoot]);
    } catch { blockers.push("外部会话路径位于记忆体数据目录内，拒绝删除以保护会话"); }
    const runningWatcher = watcherBlocker(context, memoryId, DATA_ROOT, db);
    if (runningWatcher) blockers.push(runningWatcher);
    let tables = {};
    if (db) {
      try {
        tables = readOwnedRows(db, memoryId);
        if (tables.threads?.rows?.some(row => row.id === memoryId)) {
          const children = db.prepare("SELECT id FROM threads WHERE parent_thread_id=? AND id<>?").all(memoryId, memoryId);
          if (children.length) blockers.push(`存在引用此记忆体的子线程（${children.map(row => row.id).join("、")}），拒绝删除`);
        }
      } catch { blockers.push("读取共享数据库失败，拒绝删除"); }
    }
    const impact = impactFrom(tables, inventory, moduleInventory, bindingList);
    const reason = blockers.length ? [...new Set(blockers)].join("；") : null;
    const canonicalRows = Object.fromEntries(Object.entries(tables).map(([name, record]) => [
      name, [...record.rows].map(row => JSON.stringify(row)).sort(),
    ]));
    const fingerprint = {
      memoryId, label,
      config: configEntries(memoryId),
      files: inventory?.files || null,
      moduleFiles: moduleInventory?.files || null,
      databaseRows: sha256(JSON.stringify(canonicalRows)),
      configFiles: {
        memory: sha256(fs.readFileSync(path.join(context.root, "memory.json"), "utf8")),
        bindings: sha256(fs.readFileSync(path.join(context.root, "bindings.json"), "utf8")),
        watcher: sha256(fs.readFileSync(path.join(context.root, "watcher.json"), "utf8")),
        receipt: sha256(fs.readFileSync(path.join(context.root, ".layout-v1.json"), "utf8")),
      },
    };
    const token = reason ? null : sha256(JSON.stringify(fingerprint));
    return {
      ...base, allowed: !reason, reason, token, recoverable: !reason, impact,
      fingerprint, context, bindingList, moduleRoot, tables, db,
    };
  } finally {
    if (closeDb && db) db.close();
  }
}

function previewMemoryDeletion(memoryId) {
  const result = inspectMemory(memoryId);
  return {
    memoryId: result.memoryId, label: result.label, allowed: result.allowed, reason: result.reason,
    token: result.token, recoverable: result.recoverable, impact: result.impact,
  };
}

function readDeleteBatchFile(file) {
  if (!file) throw new Error("请通过 --batch-file 提供删除确认文件");
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error("删除确认文件必须是普通文件");
  if (process.platform !== "win32" && (stat.mode & 0o077) !== 0) throw new Error("删除确认文件必须是 0600 权限");
  const input = readJson(file);
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("删除确认文件格式无效");
  if (typeof input.token !== "string" || !input.token) throw new Error("删除确认文件缺少 token");
  if (typeof input.confirmation !== "string" || !input.confirmation) throw new Error("删除确认文件缺少 confirmation");
  return input;
}

function acquireDeleteLock() {
  const lockDir = path.join(DATA_ROOT, ".memory-delete.lock");
  try {
    fs.mkdirSync(lockDir, { mode: 0o700 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    let owner = null;
    try { owner = readJson(path.join(lockDir, "owner.json")); } catch {}
    let active = false;
    if (Number.isSafeInteger(Number(owner?.pid)) && Number(owner.pid) > 0) {
      try { process.kill(Number(owner.pid), 0); active = true; } catch (killError) { active = killError.code !== "ESRCH"; }
    }
    if (active) throw new Error("另一个记忆体删除操作正在进行，请稍后重试");
    fs.rmSync(lockDir, { recursive: true, force: true });
    fs.mkdirSync(lockDir, { mode: 0o700 });
  }
  const token = crypto.randomUUID();
  privateJson(path.join(lockDir, "owner.json"), { pid: process.pid, token, createdAt: new Date().toISOString() });
  return () => {
    try {
      const owner = readJson(path.join(lockDir, "owner.json"));
      if (owner.token === token && Number(owner.pid) === process.pid) fs.rmSync(lockDir, { recursive: true, force: true });
    } catch {}
  };
}

function moveDirectory(source, target) {
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  fs.renameSync(source, target);
}

function removeConfigMemory(config, memoryId) {
  let changed = false;
  if (config.memories && Object.hasOwn(config.memories, memoryId)) {
    delete config.memories[memoryId];
    changed = true;
  }
  for (const [key, value] of legacyEntries(config)) {
    if (key === memoryId || value.memoryId === memoryId) {
      delete config[key];
      changed = true;
    }
  }
  return changed;
}

function writeConfigAtomic(config) {
  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true, mode: 0o700 });
  const temp = `${CONFIG_PATH}.memory-delete-${process.pid}-${Date.now()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(config, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temp, CONFIG_PATH);
}

function restoreConfigRaw(raw) {
  if (raw === null) {
    try { fs.rmSync(CONFIG_PATH, { force: true }); } catch {}
    return;
  }
  const temp = `${CONFIG_PATH}.memory-delete-${process.pid}-${Date.now()}.tmp`;
  fs.writeFileSync(temp, raw, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temp, CONFIG_PATH);
}

function deleteOwnedRows(db, memoryId) {
  if (!db) return;
  for (const table of DELETE_ORDER) {
    const item = TABLE_BY_NAME.get(table);
    if (!tableColumns(db, table)) continue;
    db.prepare(`DELETE FROM ${table} WHERE ${item.key}=?`).run(memoryId);
  }
}

function applyMemoryDeletion(memoryId, input, { now = new Date(), hooks = {} } = {}) {
  if (!input || typeof input.token !== "string" || typeof input.confirmation !== "string") throw new Error("删除确认参数不完整");
  const initial = inspectMemory(memoryId, { now });
  if (!initial.allowed) throw new Error(`不允许删除：${initial.reason}`);
  if (input.confirmation !== initial.label) throw new Error("确认库名与当前记忆体不一致");
  if (input.token !== initial.token) throw new Error("删除令牌无效或记忆体状态已变化，请重新预览");

  const releaseLock = acquireDeleteLock();
  let db = null, transactionOpen = false, backup = null, configRaw = null, configChanged = false;
  let moved = { memory: false, module: false };
  let backupRetained = false;
  const context = initial.context;
  const dataRoot = DATA_ROOT;
  const configFile = path.join(dataRoot, "stmem.json");
  try {
    if (fs.existsSync(configFile)) {
      const configStat = fs.lstatSync(configFile);
      if (configStat.isSymbolicLink()) throw new Error("stmem.json 是符号链接，拒绝写入");
      configRaw = fs.readFileSync(configFile, "utf8");
    }
    const dbPath = resolveDatabasePath(context.canonicalDir);
    if (fs.existsSync(dbPath)) {
      db = openDatabase(context.canonicalDir);
      db.exec("BEGIN IMMEDIATE");
      transactionOpen = true;
    }
    const current = inspectMemory(memoryId, { db, useProvidedDb: true, now });
    if (!current.allowed) throw new Error(`不允许删除：${current.reason}`);
    if (input.confirmation !== current.label) throw new Error("确认库名与当前记忆体不一致");
    if (input.token !== current.token) throw new Error("删除令牌无效或记忆体状态已变化，请重新预览");
    if (hooks?.beforeBackup) hooks.beforeBackup({ memoryId, context, db });

    const stamp = now.toISOString().replace(/[:.]/g, "-");
    const backupRoot = path.join(dataRoot, "backups", "deleted-memories");
    assertSafeParentChain(dataRoot, backupRoot);
    fs.mkdirSync(backupRoot, { recursive: true, mode: 0o700 });
    backup = path.join(backupRoot, `${memoryId}-${stamp}`);
    if (fs.existsSync(backup)) backup = `${backup}-${crypto.randomBytes(4).toString("hex")}`;
    fs.mkdirSync(backup, { mode: 0o700 });
    backupRetained = true;

    const tables = current.tables || readOwnedRows(db, memoryId);
    privateJson(path.join(backup, "database.json"), { schemaVersion: 1, memoryId, tables });
    privateJson(path.join(backup, "config.json"), current.config);
    privateJson(path.join(backup, "manifest.json"), {
      schemaVersion: 1, kind: "memory-deletion", memoryId, label: current.label,
      createdAt: now.toISOString(), sourceRoot: path.relative(dataRoot, context.root),
      moduleData: fs.existsSync(current.moduleRoot) ? path.relative(dataRoot, current.moduleRoot) : null,
      config: current.config, tables: Object.fromEntries(Object.entries(tables).map(([name, value]) => [name, { key: value.key, columns: value.columns, rows: value.rows.length }])),
      impact: current.impact, externalSessions: current.bindingList.map(binding => ({ id: binding.id, provider: binding.provider, externalThreadId: binding.externalThreadId || null, preserved: true })),
      recoverable: true,
    });

    moveDirectory(context.root, path.join(backup, "memory"));
    moved.memory = true;
    if (fs.existsSync(current.moduleRoot)) {
      moveDirectory(current.moduleRoot, path.join(backup, "module-data"));
      moved.module = true;
    }
    if (hooks?.afterFilesMoved) hooks.afterFilesMoved({ backup, memoryId });

    if (!configRaw || fs.readFileSync(configFile, "utf8") !== configRaw) throw new Error("注册表已变化，请重新预览");
    const config = JSON.parse(configRaw);
    if (!removeConfigMemory(config, memoryId)) throw new Error("删除目标未注册");
    writeConfigAtomic(config);
    configChanged = true;
    if (hooks?.afterConfigWritten) hooks.afterConfigWritten({ backup, memoryId });

    deleteOwnedRows(db, memoryId);
    if (hooks?.afterDatabaseDeleted) hooks.afterDatabaseDeleted({ backup, memoryId });

    if (transactionOpen) { db.exec("COMMIT"); transactionOpen = false; }
    backupRetained = false;
    return { memoryId, applied: true, recoverable: true, backup, impact: current.impact };
  } catch (error) {
    if (db && transactionOpen) { try { db.exec("ROLLBACK"); } catch {} transactionOpen = false; }
    let rollbackError = null;
    if (backup && backupRetained) {
      try {
        if (moved.memory) moveDirectory(path.join(backup, "memory"), context.root);
        if (moved.module && fs.existsSync(path.join(backup, "module-data"))) moveDirectory(path.join(backup, "module-data"), initial.moduleRoot);
        if (configChanged) restoreConfigRaw(configRaw);
        fs.rmSync(backup, { recursive: true, force: true });
      } catch (undoError) { rollbackError = undoError; }
    }
    if (rollbackError) {
      const retained = backup ? `；现场备份保留在 ${backup}` : "";
      throw new Error(`删除失败且回滚不完整：${rollbackError.message}${retained}`);
    }
    throw error;
  } finally {
    if (db) { try { db.close(); } catch {} }
    releaseLock();
  }
}

function restoreFilesFromBackup(backup, targets, movedBack) {
  for (const [name, sourceName, target] of targets) {
    const source = path.join(backup, sourceName);
    if (!fs.existsSync(source)) continue;
    if (fs.existsSync(target)) throw new Error(`恢复目标已存在：${target}`);
    moveDirectory(source, target);
    movedBack[name] = true;
  }
  return movedBack;
}

function undoRestoreFiles(backup, targets, movedBack) {
  for (const [name, sourceName, target] of targets) {
    if (!movedBack[name]) continue;
    const source = path.join(backup, sourceName);
    if (fs.existsSync(target) && !fs.existsSync(source)) moveDirectory(target, source);
  }
}

function insertRestoredRows(db, memoryId, tables, hooks = {}) {
  for (const table of RESTORE_ORDER) {
    const record = tables[table];
    if (!record || !Array.isArray(record.rows) || !record.rows.length) continue;
    const columns = tableColumns(db, table);
    if (!columns) throw new Error(`数据库中缺少表：${table}`);
    for (const column of record.columns || Object.keys(record.rows[0])) {
      if (!columns.includes(column)) throw new Error(`数据库表 ${table} 缺少列：${column}`);
    }
    const item = TABLE_BY_NAME.get(table);
    if (db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${item.key}=?`).get(memoryId).count > 0) {
      throw new Error(`恢复目标已存在记忆体数据：${table}`);
    }
    const names = record.columns || Object.keys(record.rows[0]);
    const sql = `INSERT INTO ${table} (${names.join(",")}) VALUES (${names.map(() => "?").join(",")})`;
    const insert = db.prepare(sql);
    for (const row of record.rows) insert.run(...names.map(name => row[name] === undefined ? null : row[name]));
    if (hooks?.afterRestoreTable) hooks.afterRestoreTable({ table, memoryId });
  }
}

function restoreMemoryDeletion(backupDir, { hooks = {} } = {}) {
  const backup = path.resolve(backupDir);
  const manifestFile = path.join(backup, "manifest.json");
  const manifest = readJson(manifestFile);
  if (manifest?.kind !== "memory-deletion" || !manifest.memoryId) throw new Error("不是有效的记忆体删除备份");
  const memoryId = manifest.memoryId;
  if (manifest.restoredAt) throw new Error("该删除备份已经恢复过");
  const dataRoot = DATA_ROOT;
  if (fs.existsSync(path.join(DATA_ROOT, "memories", memoryId))) throw new Error("恢复目标记忆体目录已存在");
  const currentConfig = loadConfig();
  if (currentConfig.memories && Object.hasOwn(currentConfig.memories, memoryId)) throw new Error("恢复目标已注册为记忆体");
  if (configEntries(memoryId, currentConfig).legacy.length) throw new Error("恢复目标存在旧配置项");
  const tables = readJson(path.join(backup, "database.json")).tables || {};
  const configSnapshot = readJson(path.join(backup, "config.json"));
  const configRaw = fs.existsSync(CONFIG_PATH) ? fs.readFileSync(CONFIG_PATH, "utf8") : null;
  const targets = [];
  if (manifest.sourceRoot) {
    const target = path.resolve(dataRoot, manifest.sourceRoot);
    if (!isInside(path.join(dataRoot, "memories"), target)) throw new Error("备份中的记忆体路径越界");
    targets.push(["memory", "memory", target]);
  } else targets.push(["memory", "memory", path.join(dataRoot, "memories", memoryId)]);
  if (manifest.moduleData) {
    const target = path.resolve(dataRoot, manifest.moduleData);
    if (!isInside(path.join(dataRoot, "developer-module-data"), target)) throw new Error("备份中的模块数据路径越界");
    targets.push(["module", "module-data", target]);
  } else if (fs.existsSync(path.join(backup, "module-data"))) {
    targets.push(["module", "module-data", path.join(dataRoot, "developer-module-data", memoryId)]);
  }
  for (const [, , target] of targets) {
    assertSafeParentChain(dataRoot, target);
    if (fs.existsSync(target)) throw new Error(`恢复目标已存在：${target}`);
  }
  const memoryRoot = targets.find(([name]) => name === "memory")[2];
  const dbPath = resolveDatabasePath(memoryRoot);
  let db = null, transactionOpen = false;
  const movedBack = {};
  try {
    const hasRows = Object.values(tables).some(record => Array.isArray(record?.rows) && record.rows.length);
    if (fs.existsSync(dbPath) || hasRows) {
      db = openDatabase(memoryRoot);
      db.exec("BEGIN IMMEDIATE");
      transactionOpen = true;
      db.exec("PRAGMA defer_foreign_keys=ON");
      insertRestoredRows(db, memoryId, tables, hooks);
    }
    restoreFilesFromBackup(backup, targets, movedBack);
    if (hooks?.afterRestoreFiles) hooks.afterRestoreFiles({ backup, memoryId });
    const config = loadConfig();
    let changed = false;
    if (configSnapshot?.registry) {
      config.memories = config.memories || {};
      if (Object.hasOwn(config.memories, memoryId)) throw new Error("恢复目标配置项已存在");
      config.memories[memoryId] = configSnapshot.registry;
      changed = true;
    }
    for (const entry of configSnapshot?.legacy || []) {
      if (Object.hasOwn(config, entry.key)) throw new Error(`恢复目标旧配置项已存在：${entry.key}`);
      config[entry.key] = entry.value;
      changed = true;
    }
    if (changed) writeConfigAtomic(config);
    if (transactionOpen) { db.exec("COMMIT"); transactionOpen = false; }
    const updated = { ...manifest, restoredAt: new Date().toISOString() };
    // 已提交的事务不能因标记写入失败而回退文件和注册表。
    try { privateJson(manifestFile, updated); }
    catch { return { memoryId, restored: true, backup, warning: "已恢复，但无法更新备份标记" }; }
    return { memoryId, restored: true, backup, restoredFiles: Object.keys(movedBack), configRestored: changed };
  } catch (error) {
    if (db && transactionOpen) { try { db.exec("ROLLBACK"); } catch {} transactionOpen = false; }
    try {
      undoRestoreFiles(backup, targets, movedBack);
      restoreConfigRaw(configRaw);
    } catch {}
    throw error;
  } finally {
    if (db) { try { db.close(); } catch {} }
  }
}

module.exports = {
  previewMemoryDeletion,
  readDeleteBatchFile,
  applyMemoryDeletion,
  restoreMemoryDeletion,
  inspectMemory,
};
