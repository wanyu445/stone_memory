const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { readImportSource } = require("../src/services/import-source");
const { readDshExport } = require("../src/services/dsh-session-log");
const header = { id: "sample-dsh", version: 4, createdAt: 1000, isSeeded: false };
const event = (seq, type, data, extra = {}) => ({ seq, time: 1800000000000 + seq, type, data, ...extra });

test("canonical DSH import retains original conversations hidden by compaction and filters checkpoint", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-dsh-import-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const rows = [header,
    event(0, "user/message", { content: [{ type: "text", text: "真实输入" }], source: { kind: "user" } }, { surfaceOp: "append" }),
    event(1, "assistant/message", { message: { content: [{ type: "text", text: "真实回答" }] } }, { surfaceOp: "append" }),
    event(2, "compaction/start", { compactionId: "compact-1" }),
    event(3, "user/message", { source: { kind: "compact-checkpoint" }, content: [{ type: "text", text: "压缩摘要" }] }, { surfaceOp: { op: "replace", startSeq: 0, endSeq: 1 } }),
    event(4, "user/message", { source: { kind: "plugin", plugin: "memory" }, content: [{ type: "text", text: "插件注入" }] }, { surfaceOp: "append" }),
  ];
  const filePath = path.join(dir, "session.jsonl");
  fs.writeFileSync(filePath, rows.map(JSON.stringify).join("\n") + "\n");
  const result = readImportSource({ filePath });
  assert.equal(result.preview.format, "dsh");
  assert.equal(result.preview.valid, 2);
  assert.equal(result.preview.filtered, 3);
  assert.equal(result.preview.invalid, 0);
  assert.deepEqual(result.records.filter(row => !row.excludedReason).map(row => row.message.text), ["真实输入", "真实回答"]);
  assert.deepEqual(result.records[0].raw, rows[1]);
});

test("DSH refuses unsupported versions and sequence gaps", () => {
  assert.throws(() => readDshExport([{ ...header, version: 5 }]), /v4/);
  assert.throws(() => readDshExport([header, event(2, "user/message", {})]), /seq 0/);
});

test("DSH official ingest keeps full events and repeat import is idempotent", t => {
  const { MemoryStore } = require("../src/storage/memory-store");
  const { ingestRecords } = require("../src/services/thread-ingest");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-dsh-ingest-"));
  const store = new MemoryStore({ memoryDir: dir, threadId: "dsh-test-memory" });
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const events = [
    event(0, "user/message", { content: [{ type: "text", text: "请记住今天的计划" }], source: { kind: "user" } }),
    event(1, "assistant/message", { message: { content: [{ type: "text", text: "好的，今天先完成接入" }] } }),
    event(2, "compaction/end", { compactionId: "compaction-test" }),
  ];
  const records = readDshExport([header, ...events]).records;
  const fullDir = path.join(dir, "archive", "full");
  const first = ingestRecords(records, { memoryStore: store, fullDir, format: "dsh" });
  const second = ingestRecords(records, { memoryStore: store, fullDir, format: "dsh" });
  assert.equal(first.imported, 2);
  assert.equal(first.fullBacked, 3);
  assert.equal(second.imported, 0);
  assert.equal(second.fullBacked, 0);
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM messages WHERE thread_id=?").get("dsh-test-memory").n, 2);
  const date = records[0].message.timestamp.slice(0, 10);
  const full = fs.readFileSync(path.join(fullDir, date.slice(0, 4), date.slice(5, 7), date + ".jsonl"), "utf8").trim().split("\n").map(JSON.parse);
  assert.deepEqual(full, events);
});

test("DSH malformed exports reject without silently dropping a torn line", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-dsh-torn-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, "torn.jsonl");
  fs.writeFileSync(filePath, JSON.stringify(header) + '\n{"seq":0');
  assert.throws(() => readImportSource({ filePath }), /拒绝部分导入/);
});

test("host export flushes, reads a logical handle and closes it", async () => {
  const { exportLogicalSession } = await import("../integrations/dsh/command-rebuild/export-session.js");
  const calls = [];
  const handle = { header, async read() { calls.push("read"); return { events: [] }; }, async close() { calls.push("close"); } };
  const text = await exportLogicalSession({ sessions: { async flush() { calls.push("flush"); } }, sessionPersistence: { async open(id, mode) { assert.equal(id, header.id); assert.equal(mode, "read"); calls.push("open"); return handle; } } }, { id: header.id }, new AbortController().signal);
  assert.deepEqual(calls, ["flush", "open", "read", "close"]);
  assert.equal(JSON.parse(text).id, header.id);
});

test("DSH logical export passes the public CLI preview/apply and duplicate import path", t => {
  const { spawnSync } = require("node:child_process");
  const { childEnvWithHome } = require("../test-support/child-env");
  const Database = require("better-sqlite3");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-dsh-cli-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = childEnvWithHome(home);
  delete env.NODE_TEST_CONTEXT;
  const cli = path.join(__dirname, "..", "bin", "stmem");
  function run(args) {
    const result = spawnSync(process.execPath, [cli, ...args], { env, encoding: "utf8", timeout: 30000 });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.ok(result.stdout.trim(), `CLI returned no output: ${JSON.stringify({ args, error: result.error?.message, status: result.status, stderr: result.stderr })}`);
    return JSON.parse(result.stdout);
  }
  const memory = run(["memory", "create", "--name", "DSH fixture"]).memory;
  const source = path.join(home, "dsh-export.jsonl");
  fs.writeFileSync(source, [header,
    event(0, "user/message", { source: { kind: "user" }, content: [{ type: "text", text: "请帮我记录这次测试" }] }),
    event(1, "assistant/message", { message: { content: [{ type: "text", text: "这次是隔离导入测试" }] } }),
  ].map(JSON.stringify).join("\n") + "\n");
  const args = ["import", "--memory", memory.memoryId, "--source", source, "--json"];
  assert.equal(run(args).previewOnly, true);
  const first = run([...args, "--apply"]);
  assert.equal(first.imported, 2);
  assert.equal(first.results[0].format, "dsh");
  assert.equal(run([...args, "--apply"]).imported, 0);
  const db = new Database(path.join(home, ".stone_memory", "stone-memory.db"), { readonly: true });
  try {
    assert.equal(db.prepare("SELECT count(*) AS n FROM messages WHERE thread_id=?").get(memory.memoryId).n, 2);
  } finally { db.close(); }
});
