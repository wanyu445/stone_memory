const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const originalHome = process.env.HOME;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-dsh-realtime-"));
process.env.HOME = home;

const { createMemory } = require("../src/services/memory-setup");
const { applyBindingAdd } = require("../src/services/memory-binding-config");
const { encodeDshSessionSegment } = require("../src/lib/dsh-session-storage");
const { MemoryStore } = require("../src/storage/memory-store");
const cli = path.join(__dirname, "..", "bin", "stmem");

test.after(() => {
  process.env.HOME = originalHome;
  fs.rmSync(home, { recursive: true, force: true });
});

function run(args) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: path.join(__dirname, ".."), env: { ...process.env, HOME: home }, encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout.trim();
}

function event(seq, type, data) {
  return { seq, time: Date.parse("2026-11-02T08:00:00Z") + seq, type, data };
}

test("DSH sync stores every logical event in full and only real dialogue in archive", () => {
  const memory = createMemory({ label: "DSH realtime" });
  const sessionRoot = path.join(home, "dsh-sessions");
  const sessionId = "session-realtime-1";
  const sessionDir = path.join(sessionRoot, "--workspace--", encodeDshSessionSegment(sessionId));
  fs.mkdirSync(sessionDir, { recursive: true });
  fs.writeFileSync(path.join(sessionDir, "session.v4.jsonl.zstd"), "host-owned");
  const binding = applyBindingAdd(memory.memoryId, {
    provider: "dsh", externalThreadId: sessionId, sessionRoot, mode: "primary",
  }).binding;
  const source = path.join(home, "logical.jsonl");
  const header = { version: 4, id: sessionId, createdAt: 1, isSeeded: false };
  const events = [
    event(0, "user/message", { content: [{ type: "text", text: "真实用户输入" }], source: { kind: "user" } }),
    event(1, "tool/call", { callId: "call-1", name: "bash", arguments: "{}" }),
    event(2, "tool/result", { message: { role: "tool", content: [{ type: "text", text: "工具结果" }], source: { callId: "call-1" } } }),
    event(3, "assistant/message", { message: { content: [{ type: "text", text: "真实助手回复" }] } }),
    event(4, "user/message", { content: [{ type: "text", text: "插件注入上下文" }], source: { kind: "plugin", plugin: "test" } }),
  ];
  const write = () => fs.writeFileSync(source, [header, ...events].map(JSON.stringify).join("\n") + "\n");
  write();

  const args = ["sync", "--memory", memory.memoryId, "--binding", binding.id, "--source", source];
  assert.match(run(args), /archive \+2 条，full \+5 条/);
  assert.equal(run(args), "已是最新");
  events.push(event(5, "assistant/message", { message: { content: [{ type: "text", text: "新增回复" }] } }));
  write();
  assert.match(run(args), /incremental 读取 1 个 DSH 逻辑事件，archive \+1 条，full \+1 条/);

  const store = new MemoryStore({ memoryDir: path.join(memory.directory, "memory"), threadId: memory.memoryId });
  try {
    const rows = store.db.prepare("SELECT role,text FROM messages WHERE thread_id=? ORDER BY timestamp,message_seq").all(memory.memoryId);
    assert.deepEqual(rows, [
      { role: "user", text: "真实用户输入" },
      { role: "assistant", text: "真实助手回复" },
      { role: "assistant", text: "新增回复" },
    ]);
  } finally { store.close(); }
  const fullFile = path.join(memory.directory, "memory", "archive", "full", "2026", "11", "2026-11-02.jsonl");
  assert.equal(fs.readFileSync(fullFile, "utf8").trim().split("\n").length, 6);
  const cursor = JSON.parse(fs.readFileSync(path.join(memory.directory, ".sync-state", `${binding.id}.json`), "utf8"));
  assert.equal(cursor.provider, "dsh");
  assert.equal(cursor.nextSeq, 6);
});

test("DSH cursor falls back to full idempotent reconciliation when its committed prefix changes", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-dsh-cursor-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, "logical.jsonl");
  const state = path.join(dir, "state.json");
  const header = { version: 4, id: "s", createdAt: 1, isSeeded: false };
  const original = event(0, "user/message", { content: [{ type: "text", text: "a" }], source: { kind: "user" } });
  fs.writeFileSync(source, [header, original].map(JSON.stringify).join("\n") + "\n");
  const { readDshSnapshotDelta } = require("../src/services/dsh-sync-source");
  const { commitThreadCursor } = require("../src/services/thread-sync-cursor");
  const first = readDshSnapshotDelta(source, state, "s");
  commitThreadCursor(state, first.nextState);
  const changed = event(0, "user/message", { content: [{ type: "text", text: "changed" }], source: { kind: "user" } });
  fs.writeFileSync(source, [header, changed].map(JSON.stringify).join("\n") + "\n");
  const replay = readDshSnapshotDelta(source, state, "s");
  assert.equal(replay.mode, "full");
  assert.equal(replay.records.length, 1);
});
