const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const originalHome = process.env.HOME;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-dsh-binding-"));
process.env.HOME = home;

const { createMemory } = require("../src/services/memory-setup");
const { encodeDshSessionSegment, findDshSessionArtifact } = require("../src/lib/dsh-session-storage");
const {
  applyBindingAdd, readBindingConfig, resolveBindingByExternalSession,
  resolvePrimaryBinding, planBindingSuccessorDiscovery, planBindingSwitch,
} = require("../src/services/memory-binding-config");
const { MemoryStore } = require("../src/storage/memory-store");
const cli = path.join(__dirname, "..", "bin", "stmem");

function run(args) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: path.join(__dirname, ".."), env: { ...process.env, HOME: home }, encoding: "utf8",
  });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test.after(() => {
  process.env.HOME = originalHome;
  fs.rmSync(home, { recursive: true, force: true });
});

test("DSH Binding validates the encoded persistence directory without parsing its physical generation", () => {
  const memory = createMemory({ label: "DSH Binding" });
  const sessionRoot = path.join(home, "dsh-sessions");
  const sessionId = "session:中文/~";
  const sessionDir = path.join(sessionRoot, "--home-eurus-project--", encodeDshSessionSegment(sessionId));
  fs.mkdirSync(sessionDir, { recursive: true });
  const artifact = path.join(sessionDir, "session.v4.jsonl.zstd");
  fs.writeFileSync(artifact, "not parsed by Stone");

  assert.equal(findDshSessionArtifact(sessionRoot, sessionId).file, artifact);
  const applied = applyBindingAdd(memory.memoryId, {
    provider: "dsh", externalThreadId: sessionId, sessionRoot, mode: "primary",
  });
  assert.equal(applied.changed, true);
  assert.equal(applied.binding.provider, "dsh");
  assert.equal(applied.binding.resolvedSessionArtifact, artifact);
  assert.equal(applied.binding.resolvedThreadFile, null);
  assert.equal(applied.automationEnabled, true);
  const watcher = JSON.parse(fs.readFileSync(path.join(memory.directory, "watcher.json"), "utf8"));
  assert.equal(watcher.enabled, true);
  assert.equal(watcher.modules.archive, true);
  assert.equal(readBindingConfig(memory.memoryId).primaryBindingId, applied.binding.id);
  assert.equal(resolveBindingByExternalSession("dsh", sessionId).memoryId, memory.memoryId);
  assert.equal(run(["binding", "resolve", "--provider", "dsh", "--external-thread", sessionId]).bindingId, applied.binding.id);
  assert.equal(resolvePrimaryBinding(memory.memoryId).resolvedSessionArtifact, artifact);
  assert.equal(planBindingSuccessorDiscovery(memory.memoryId).candidates.length, 0);
  assert.throws(() => planBindingSwitch(memory.memoryId, applied.binding.id), /不能走文件备份\/替换式 switch/);
  const hostPlan = run([
    "rebuild", "--memory", memory.memoryId, "--binding", applied.binding.id,
    "--runtime", "dsh", "--dsh-host-plan", "--cutoff", "2026-10-31",
  ]);
  assert.equal(hostPlan.bindingId, applied.binding.id);
  assert.equal(hostPlan.externalThreadId, sessionId);

  const source = path.join(home, "logical-export.jsonl");
  fs.writeFileSync(source, [
    { version: 4, id: sessionId, createdAt: 1, isSeeded: false },
    { type: "user/message", seq: 0, time: 2, data: { role: "user", content: [{ type: "text", text: "hello" }], source: { kind: "user" } } },
    { type: "assistant/message", seq: 1, time: 3, data: { message: { role: "assistant", content: [{ type: "text", text: "hi" }], source: { kind: "model", provider: "test", model: "test" } } } },
  ].map(JSON.stringify).join("\n") + "\n");
  const imported = run(["binding", "import", "--memory", memory.memoryId, "--binding", applied.binding.id, "--source", source, "--apply"]);
  assert.equal(imported.inserted, 2);
  const store = new MemoryStore({ memoryDir: path.join(memory.directory, "memory"), threadId: memory.memoryId });
  try {
    assert.equal(store.db.prepare("SELECT COUNT(*) count FROM messages WHERE binding_id=?").get(applied.binding.id).count, 2);
  } finally { store.close(); }
});
