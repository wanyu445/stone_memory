const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync, spawn } = require("child_process");

const REPO_ROOT = path.resolve(__dirname, "..");
const root = REPO_ROOT;
const stmem = path.join(root, "bin", "stmem");

function envFor(home) {
  const env = { ...process.env, HOME: home };
  if (process.platform === "win32") env.USERPROFILE = home;
  env.STMEM_DB_PATH = path.join(home, ".stone_memory", "stone-memory.db");
  delete env.NODE_TEST_CONTEXT;
  return env;
}

function run(home, args) {
  return spawnSync(process.execPath, [stmem, ...args], { cwd: root, env: envFor(home), encoding: "utf8" });
}

function runCode(home, code, args = []) {
  return spawnSync(process.execPath, ["-e", code, ...args], { cwd: root, env: envFor(home), encoding: "utf8" });
}

function json(result, context) {
  assert.equal(result.status, 0, `${context}\nstdout: ${result.stdout}\nstderr: ${result.stderr}`);
  return JSON.parse(result.stdout);
}

function writePrivateJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

function seedMemory(home, memoryId, label, { withData = true, sessionRoot } = {}) {
  const stone = path.join(home, ".stone_memory");
  const memoryRoot = path.join(stone, "memories", memoryId);
  const sessionFile = sessionRoot ? path.join(sessionRoot, `ext-${memoryId}.jsonl`) : null;
  const script = `
    const fs = require("fs");
    const path = require("path");
    const Database = require("better-sqlite3");
    const { MemoryStore } = require(${JSON.stringify(path.join(root, "src/storage/memory-store"))});
    const { NotebookStore } = require(${JSON.stringify(path.join(root, "src/storage/notebook-store"))});
    const [id, label, memoryRoot, withData, sessionRoot, sessionFile] = process.argv.slice(1);
    const store = new MemoryStore({ memoryDir: path.join(memoryRoot, "memory"), threadId: id });
    store.registerThread({ runtime: "codex", purpose: "accompany", label });
    if (withData === "1") {
      store.insertMessages([
        { timestamp: "2026-09-20T06:35:00Z", sourceDate: "2026-09-20", role: "user", text: label + " 第一条原文" },
        { timestamp: "2026-09-20T06:36:00Z", sourceDate: "2026-09-20", role: "assistant", text: label + " 回复" },
      ]);
      store.replaceDay("2026-09-20", {
        feelings: [{ id: id + "-f", eventTime: "2026-09-20T06:35:00Z", content: label + " 的摘要", importance: 4 }],
        features: [{ id: id + "-ft", category: "work", content: label + " 的特征", importance: 3 }],
        source: "manual",
      });
    }
    store.close();
    if (withData === "1") {
      const notebook = new NotebookStore({ threadId: id, memoryDir: path.join(memoryRoot, "memory"), root: path.join(memoryRoot, "memory", "notebook") });
      const topic = notebook.createTopic({ name: label + " 的书" });
      notebook.writeEntry({ topicId: topic.id, title: label + " 的笔记", body: "笔记正文" });
      notebook.close();
      fs.mkdirSync(path.join(process.env.HOME, ".stone_memory", "developer-module-data", id, "dream-lab"), { recursive: true });
      fs.writeFileSync(path.join(process.env.HOME, ".stone_memory", "developer-module-data", id, "dream-lab", "dream.txt"), "梦境");
    }
    fs.writeFileSync(path.join(memoryRoot, "rules", "custom.md"), "自定义规则", { mode: 0o600 });
    const bindingsFile = path.join(memoryRoot, "bindings.json");
    const bindings = JSON.parse(fs.readFileSync(bindingsFile, "utf8"));
    bindings.revision = 1;
    bindings.primaryBindingId = "binding-" + id;
    bindings.bindings = [{
      id: "binding-" + id, provider: "codex", externalThreadId: "ext-" + id,
      sessionRoot: sessionRoot || path.join(process.env.HOME, "sessions"), mode: "primary", enabled: true,
    }];
    fs.writeFileSync(bindingsFile, JSON.stringify(bindings, null, 2));
    if (sessionRoot) {
      fs.mkdirSync(sessionRoot, { recursive: true });
      fs.writeFileSync(sessionFile, JSON.stringify({ external: true, id }) + "\\n");
    }
    const configFile = path.join(process.env.HOME, ".stone_memory", "stmem.json");
    const config = JSON.parse(fs.readFileSync(configFile, "utf8"));
    config.memories[id] = { ...(config.memories[id] || {}), memoryId: id, label, status: "active" };
    config["ext-" + id] = { memoryId: id, label, runtime: "codex", purpose: "accompany", threadId: "ext-" + id };
    fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
    const db = new Database(path.join(process.env.HOME, ".stone_memory", "stone-memory.db"));
    db.prepare("INSERT OR REPLACE INTO memory_bindings (id,memory_id,provider,external_thread_id,thread_file,mode,enabled,capabilities_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run("binding-" + id, id, "codex", "ext-" + id, sessionFile, "primary", 1, "{}", "2026-09-20T00:00:00Z", "2026-09-20T00:00:00Z");
    db.close();
  `;
  const result = runCode(home, script, [memoryId, label, memoryRoot, withData ? "1" : "0", sessionRoot || "", sessionFile || ""]);
  assert.equal(result.status, 0, result.stderr);
  return { memoryRoot, sessionFile };
}

function fixture(t, prefix = "stmem-memory-delete-") {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const created = json(run(home, ["memory", "create", "--name", "正式记忆体"]), "create").memory;
  const sessionRoot = path.join(home, "sessions");
  const seeded = seedMemory(home, created.memoryId, "正式记忆体", { sessionRoot });
  return { home, memoryId: created.memoryId, root: seeded.memoryRoot, sessionRoot, sessionFile: seeded.sessionFile };
}

function batchFile(home, value, mode = 0o600) {
  const file = path.join(home, `batch-${Math.random().toString(16).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify(value), { encoding: "utf8", mode });
  fs.chmodSync(file, mode);
  return file;
}

function dbCounts(home, memoryId) {
  const result = runCode(home, `
    const Database = require("better-sqlite3");
    const db = new Database(process.argv[1], { readonly: true });
    const tables = ["threads","messages","feelings","features","notebook_topics","notebook_entries","memory_bindings"];
    const out = {};
    for (const table of tables) {
      const column = table === "threads" ? "id" : (table === "memory_bindings" ? "memory_id" : "thread_id");
      out[table] = db.prepare("SELECT COUNT(*) AS count FROM " + table + " WHERE " + column + "=?").get(process.argv[2]).count;
    }
    db.close();
    process.stdout.write(JSON.stringify(out));
  `, [path.join(home, ".stone_memory", "stone-memory.db"), memoryId]);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test("memory-v1 正式库预览只读、确认删除并可从备份恢复，共享 SQLite 保持隔离", t => {
  const { home, memoryId, root: memoryRoot, sessionFile } = fixture(t);
  const other = json(run(home, ["memory", "create", "--name", "保留库"]), "create other").memory;
  seedMemory(home, other.memoryId, "保留库");
  const before = dbCounts(home, memoryId);
  const beforeOther = dbCounts(home, other.memoryId);
  const originalSession = fs.readFileSync(sessionFile, "utf8");

  const preview = json(run(home, ["memory", "delete", "--memory", memoryId, "--preview"]), "preview");
  assert.equal(preview.memoryId, memoryId);
  assert.equal(preview.label, "正式记忆体");
  assert.equal(preview.allowed, true);
  assert.equal(preview.reason, null);
  assert.equal(preview.recoverable, true);
  assert.match(preview.token, /^[a-f0-9]{64}$/);
  assert.equal(preview.impact.bindings, 1);
  assert.equal(preview.impact.bindingRows, 1);
  assert.equal(preview.impact.messages, 2);
  assert.equal(preview.impact.feelings, 1);
  assert.equal(preview.impact.features, 1);
  assert.equal(preview.impact.notes, 1);
  assert.equal(preview.impact.notebooks, 1);
  assert.equal(preview.impact.externalSessions, 1);
  assert.equal(preview.impact.moduleDataFiles, 1);
  assert.equal(fs.existsSync(memoryRoot), true);
  assert.deepEqual(dbCounts(home, memoryId), before);
  const backups = path.join(home, ".stone_memory", "backups", "deleted-memories");
  assert.equal(fs.existsSync(backups), false);

  const mutate = runCode(home, `
    const Database = require("better-sqlite3");
    const db = new Database(process.argv[1]);
    db.prepare("UPDATE messages SET text = replace(text, '第一条', '第二条') WHERE thread_id=?").run(process.argv[2]);
    db.close();
  `, [path.join(home, ".stone_memory", "stone-memory.db"), memoryId]);
  assert.equal(mutate.status, 0, mutate.stderr);
  const staleFile = batchFile(home, { token: preview.token, confirmation: preview.label });
  const stale = run(home, ["memory", "delete", "--memory", memoryId, "--batch-file", staleFile, "--apply"]);
  assert.notEqual(stale.status, 0);
  assert.match(stale.stderr, /状态已变化|令牌/);
  assert.equal(fs.existsSync(memoryRoot), true);
  assert.deepEqual(dbCounts(home, memoryId), before);
  const revert = runCode(home, `
    const Database = require("better-sqlite3");
    const db = new Database(process.argv[1]);
    db.prepare("UPDATE messages SET text = replace(text, '第二条', '第一条') WHERE thread_id=?").run(process.argv[2]);
    db.close();
  `, [path.join(home, ".stone_memory", "stone-memory.db"), memoryId]);
  assert.equal(revert.status, 0, revert.stderr);
  const refreshed = json(run(home, ["memory", "delete", "--memory", memoryId, "--preview"]), "refreshed preview");
  assert.equal(refreshed.allowed, true);
  preview.token = refreshed.token;

  const wrongName = batchFile(home, { token: preview.token, confirmation: "别的库名" });
  const rejectedName = run(home, ["memory", "delete", "--memory", memoryId, "--batch-file", wrongName, "--apply"]);
  assert.notEqual(rejectedName.status, 0);
  assert.match(rejectedName.stderr, /确认库名/);
  assert.equal(fs.existsSync(memoryRoot), true);

  const wrongToken = batchFile(home, { token: "0".repeat(64), confirmation: preview.label });
  const rejectedToken = run(home, ["memory", "delete", "--memory", memoryId, "--batch-file", wrongToken, "--apply"]);
  assert.notEqual(rejectedToken.status, 0);
  assert.match(rejectedToken.stderr, /令牌/);
  assert.equal(fs.existsSync(memoryRoot), true);

  const publicFile = batchFile(home, { token: preview.token, confirmation: preview.label }, 0o644);
  const rejectedMode = run(home, ["memory", "delete", "--memory", memoryId, "--batch-file", publicFile, "--apply"]);
  assert.notEqual(rejectedMode.status, 0);
  assert.match(rejectedMode.stderr, /0600/);
  assert.equal(fs.existsSync(memoryRoot), true);

  const goodFile = batchFile(home, { token: preview.token, confirmation: preview.label });
  const applied = json(run(home, ["memory", "delete", "--memory", memoryId, "--batch-file", goodFile, "--apply"]), "apply");
  assert.equal(applied.memoryId, memoryId);
  assert.equal(applied.applied, true);
  assert.equal(applied.recoverable, true);
  assert.equal(fs.existsSync(memoryRoot), false);
  assert.equal(fs.existsSync(path.join(home, ".stone_memory", "developer-module-data", memoryId)), false);
  assert.equal(fs.existsSync(applied.backup), true);
  assert.equal(fs.existsSync(path.join(applied.backup, "memory", "memory.json")), true);
  assert.equal(fs.existsSync(path.join(applied.backup, "database.json")), true);
  const config = json(runCode(home, 'process.stdout.write(require("fs").readFileSync(process.env.HOME+"/.stone_memory/stmem.json","utf8"))'), "config");
  assert.equal(config.memories?.[memoryId], undefined);
  assert.equal(config[`ext-${memoryId}`], undefined);
  assert.deepEqual(dbCounts(home, memoryId), { threads:0, messages:0, feelings:0, features:0, notebook_topics:0, notebook_entries:0, memory_bindings:0 });
  assert.deepEqual(dbCounts(home, other.memoryId), beforeOther);
  assert.equal(fs.readFileSync(sessionFile, "utf8"), originalSession);

  const restoreCode = `
    const { restoreMemoryDeletion } = require(${JSON.stringify(path.join(REPO_ROOT, "src/services/memory-deletion"))});
    process.stdout.write(JSON.stringify(restoreMemoryDeletion(process.argv[1])));
  `;
  const restored = json(runCode(home, restoreCode, [applied.backup]), "restore");
  assert.equal(restored.restored, true);
  assert.equal(restored.memoryId, memoryId);
  assert.equal(fs.existsSync(memoryRoot), true);
  assert.equal(fs.existsSync(path.join(memoryRoot, "rules", "custom.md")), true);
  assert.equal(fs.existsSync(path.join(home, ".stone_memory", "developer-module-data", memoryId, "dream-lab", "dream.txt")), true);
  assert.deepEqual(dbCounts(home, memoryId), before);
  assert.deepEqual(dbCounts(home, other.memoryId), beforeOther);
  const restoredConfig = json(runCode(home, 'process.stdout.write(require("fs").readFileSync(process.env.HOME+"/.stone_memory/stmem.json","utf8"))'), "restored config");
  assert.equal(restoredConfig.memories?.[memoryId]?.label, "正式记忆体");
  assert.equal(restoredConfig[`ext-${memoryId}`]?.memoryId, memoryId);
  assert.equal(fs.readFileSync(sessionFile, "utf8"), originalSession);
});

test("删除运行中、任务中、旧布局、缺少布局凭据或外部会话受威胁的记忆体时具体拒绝", async t => {
  const { home, memoryId } = fixture(t, "stmem-memory-delete-block-");

  const jobScript = `
    const Database = require("better-sqlite3");
    const db = new Database(process.argv[1]);
    db.prepare("INSERT INTO mining_jobs (id,thread_id,source_date,mode,trigger_type,publish_strategy,status,created_at) VALUES (?,?,?,?,?,?,?,?)")
      .run("job-running", process.argv[2], "2026-09-20", "full", "cli", "auto", "running", new Date().toISOString());
    db.close();
  `;
  const job = runCode(home, jobScript, [path.join(home, ".stone_memory", "stone-memory.db"), memoryId]);
  assert.equal(job.status, 0, job.stderr);
  const runningPreview = json(run(home, ["memory", "delete", "--memory", memoryId, "--preview"]), "running preview");
  assert.equal(runningPreview.allowed, false);
  assert.match(runningPreview.reason, /运行中的挖掘任务/);
  assert.equal(runningPreview.token, null);
  const runningApply = run(home, ["memory", "delete", "--memory", memoryId, "--batch-file", batchFile(home, { token: "x", confirmation: "正式记忆体" }), "--apply"]);
  assert.notEqual(runningApply.status, 0);
  assert.match(runningApply.stderr, /不允许删除/);
  runCode(home, `
    const Database = require("better-sqlite3");
    const db = new Database(process.argv[1]); db.prepare("DELETE FROM mining_jobs WHERE id='job-running'").run(); db.close();
  `, [path.join(home, ".stone_memory", "stone-memory.db")]);

  const blockRoot = path.join(home, ".stone_memory", "memories", memoryId);
  const lockDir = path.join(blockRoot, ".watcher.lock");
  fs.mkdirSync(lockDir);
  const watcher = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", "scripts/watcher.js"], { stdio: "ignore" });
  t.after(() => { try { watcher.kill(); } catch {} });
  await new Promise(resolve => setTimeout(resolve, 80));
  fs.writeFileSync(path.join(lockDir, "owner.json"), JSON.stringify({ pid: watcher.pid, marker: "scripts/watcher.js" }));
  const lockPreview = json(run(home, ["memory", "delete", "--memory", memoryId, "--preview"]), "lock preview");
  assert.equal(lockPreview.allowed, false);
  assert.match(lockPreview.reason, /Watcher 正在运行/);
  fs.rmSync(lockDir, { recursive: true, force: true });
  watcher.kill();

  const receipt = path.join(blockRoot, ".layout-v1.json");
  const savedReceipt = fs.readFileSync(receipt, "utf8");
  const configPath = path.join(home, ".stone_memory", "stmem.json");
  const configBeforeReceipt = fs.readFileSync(configPath, "utf8");
  const configWithoutLegacy = JSON.parse(configBeforeReceipt);
  delete configWithoutLegacy[`ext-${memoryId}`];
  fs.writeFileSync(configPath, JSON.stringify(configWithoutLegacy, null, 2));
  fs.rmSync(receipt);
  const broken = json(run(home, ["memory", "delete", "--memory", memoryId, "--preview"]), "broken receipt");
  assert.equal(broken.allowed, false);
  assert.match(broken.reason, /布局凭据/);
  fs.writeFileSync(receipt, savedReceipt);
  fs.writeFileSync(configPath, configBeforeReceipt);

  const bindingsFile = path.join(blockRoot, "bindings.json");
  const bindings = JSON.parse(fs.readFileSync(bindingsFile, "utf8"));
  const savedBindings = JSON.stringify(bindings, null, 2);
  bindings.bindings[0].sessionRoot = path.join(blockRoot, "external-session");
  fs.writeFileSync(bindingsFile, JSON.stringify(bindings, null, 2));
  const externalPreview = json(run(home, ["memory", "delete", "--memory", memoryId, "--preview"]), "external preview");
  assert.equal(externalPreview.allowed, false);
  assert.match(externalPreview.reason, /外部会话路径位于记忆体数据目录内/);
  fs.writeFileSync(bindingsFile, savedBindings);

  const lockFreePreview = json(run(home, ["memory", "delete", "--memory", memoryId, "--preview"]), "pre-lock preview");
  assert.equal(lockFreePreview.allowed, true);
  const deleteLock = path.join(home, ".stone_memory", ".memory-delete.lock");
  fs.mkdirSync(deleteLock);
  fs.writeFileSync(path.join(deleteLock, "owner.json"), JSON.stringify({ pid: process.pid, token: "other", createdAt: new Date().toISOString() }));
  const lockFile = batchFile(home, { token: lockFreePreview.token, confirmation: lockFreePreview.label });
  const concurrent = run(home, ["memory", "delete", "--memory", memoryId, "--batch-file", lockFile, "--apply"]);
  assert.notEqual(concurrent.status, 0);
  assert.match(concurrent.stderr, /另一个记忆体删除操作/);
  fs.rmSync(deleteLock, { recursive: true, force: true });
  assert.equal(fs.existsSync(blockRoot), true);

  if (process.platform !== "win32") {
    const moduleDataRoot = path.join(home, ".stone_memory", "developer-module-data");
    const movedModuleData = path.join(home, "external-module-data");
    fs.renameSync(moduleDataRoot, movedModuleData);
    fs.symlinkSync(movedModuleData, moduleDataRoot, "dir");
    const symlinkPreview = json(run(home, ["memory", "delete", "--memory", memoryId, "--preview"]), "parent symlink preview");
    assert.equal(symlinkPreview.allowed, false);
    assert.match(symlinkPreview.reason, /开发者模块数据目录/);
    fs.unlinkSync(moduleDataRoot);
    fs.renameSync(movedModuleData, moduleDataRoot);
  }

  const legacyHome = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-memory-delete-legacy-"));
  t.after(() => fs.rmSync(legacyHome, { recursive: true, force: true }));
  const stone = path.join(legacyHome, ".stone_memory");
  fs.mkdirSync(path.join(stone, "runtimes", "claude", "accompany", "legacy-one"), { recursive: true });
  writePrivateJson(path.join(stone, "stmem.json"), {
    "legacy-one": { memoryId: "legacy-one", label: "旧布局", runtime: "claude", purpose: "accompany" },
  });
  const legacyPreview = json(run(legacyHome, ["memory", "delete", "--memory", "legacy-one", "--preview"]), "legacy preview");
  assert.equal(legacyPreview.allowed, false);
  assert.match(legacyPreview.reason, /旧布局/);
  assert.equal(legacyPreview.recoverable, false);
});

test("删除中途失败回滚文件、配置与 SQLite，不留下半删除状态", t => {
  const { home, memoryId, root: memoryRoot } = fixture(t, "stmem-memory-delete-rollback-");
  const beforeConfig = fs.readFileSync(path.join(home, ".stone_memory", "stmem.json"), "utf8");
  const beforeCounts = dbCounts(home, memoryId);
  const code = `
    const { previewMemoryDeletion, applyMemoryDeletion } = require(${JSON.stringify(path.join(REPO_ROOT, "src/services/memory-deletion"))});
    const memoryId = process.argv[1];
    const preview = previewMemoryDeletion(memoryId);
    try {
      applyMemoryDeletion(memoryId, { token: preview.token, confirmation: preview.label }, {
        hooks: { afterDatabaseDeleted() { throw new Error("injected failure"); } },
      });
      process.stdout.write(JSON.stringify({ failed: false }));
    } catch (error) {
      process.stdout.write(JSON.stringify({ failed: true, message: error.message }));
    }
  `;
  const result = json(runCode(home, code, [memoryId]), "rollback run");
  assert.equal(result.failed, true);
  assert.match(result.message, /injected failure/);
  assert.equal(fs.existsSync(memoryRoot), true);
  assert.equal(fs.existsSync(path.join(memoryRoot, "memory.json")), true);
  assert.equal(fs.existsSync(path.join(home, ".stone_memory", "developer-module-data", memoryId, "dream-lab", "dream.txt")), true);
  assert.equal(fs.readFileSync(path.join(home, ".stone_memory", "stmem.json"), "utf8"), beforeConfig);
  assert.deepEqual(dbCounts(home, memoryId), beforeCounts);
  const backups = path.join(home, ".stone_memory", "backups", "deleted-memories");
  assert.equal(fs.existsSync(backups) ? fs.readdirSync(backups).length : 0, 0);
  const preview = json(run(home, ["memory", "delete", "--memory", memoryId, "--preview"]), "preview after rollback");
  assert.equal(preview.allowed, true);
});

test("无新参数的旧草稿删除行为保持不变", t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-memory-delete-old-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const created = json(run(home, ["memory", "create", "--name", "临时草稿"]), "create draft").memory;
  const rootDir = path.join(home, ".stone_memory", "memories", created.memoryId);
  const preview = json(run(home, ["memory", "delete", "--memory", created.memoryId]), "old preview");
  assert.equal(preview.dryRun, true);
  assert.equal(preview.recoverable, true);
  assert.equal(fs.existsSync(rootDir), true);
  const removed = json(run(home, ["memory", "delete", "--memory", created.memoryId, "--apply"]), "old apply");
  assert.equal(removed.applied, true);
  assert.equal(fs.existsSync(rootDir), false);
  assert.equal(fs.existsSync(removed.backup), true);
});
