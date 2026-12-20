const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const originalHome = process.env.HOME;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-legacy-binding-"));
process.env.HOME = home;

const { createMemory } = require("../src/services/memory-setup");
const { appendRebuildLog, readRebuildState, updateContextUsage } = require("../src/services/rebuild-log");
const {
  readBindingConfig, applyBindingAdd, applyBindingPrimary,
  applyBindingState, resolvePrimaryBinding, planBindingSuccessorDiscovery, applyBindingSuccessorDiscovery,
} = require("../src/services/memory-binding-config");

test.after(() => {
  process.env.HOME = originalHome;
  fs.rmSync(home, { recursive: true, force: true });
});

test("纯旧布局只投影配置，不创建数据库、游标或新目录", async t => {
  const stone = path.join(home, ".stone_memory");
  fs.mkdirSync(stone, {recursive:true});
  const file = path.join(stone, "stmem.json");
  const config = JSON.stringify({ "old-id": { memoryId: "stable-id", runtime: "codex", sessionDir: home } });
  fs.writeFileSync(file, config);
  const server = await require("../src/web/server").startWebServer({ port: 0 });
  t.after(() => server.close());
  const before = fs.readdirSync(stone, { recursive: true });
  for (const id of ["old-id", "stable-id"]) {
    const result = await fetch(`http://127.0.0.1:${server.address().port}/api/libraries/${id}/bindings`);
    assert.equal(result.status, 200);
    const body = await result.json();
    assert.equal(body.memoryId, "stable-id");
    assert.equal(body.readOnly, true);
    assert.equal(body.bindings.length, 1);
    assert.equal(body.bindings[0].externalThreadId, "old-id");
    assert.equal(body.bindings[0].readOnly, true);
    assert.equal(JSON.stringify(body).includes(home), false);
  }
  assert.deepEqual(fs.readdirSync(stone, { recursive: true }), before);
  assert.equal(fs.readFileSync(file, "utf8"), config);
});

test("Codex fork successors are discovered and registered as child bindings", () => {
  const memory = createMemory({ label: "Fork 记忆" });
  const sessionRoot = path.join(home, "fork-sessions");
  fs.mkdirSync(sessionRoot, { recursive: true });
  const parentId = "019f648b-c71a-7783-8155-67206bc9eab3";
  const childId = "01a0565c-21a2-7461-bcda-4448938a1985";
  fs.writeFileSync(path.join(sessionRoot, `rollout-${parentId}.jsonl`), `${JSON.stringify({ type: "session_meta", payload: { session_id: parentId } })}\n`);
  fs.writeFileSync(path.join(sessionRoot, `rollout-${childId}.jsonl`), `${JSON.stringify({ type: "session_meta", payload: { session_id: childId, forked_from_id: parentId } })}\n`);
  applyBindingAdd(memory.memoryId, { provider: "codex", externalThreadId: parentId, sessionRoot, mode: "primary" });

  const plan = planBindingSuccessorDiscovery(memory.memoryId);
  assert.deepEqual(plan.candidates.map(item => item.externalThreadId), [childId]);
  const applied = applyBindingSuccessorDiscovery(memory.memoryId);
  assert.equal(applied.changed, true);
  assert.equal(applied.topology, "linear");
  assert.equal(applied.added[0].mode, "child");
  const after = readBindingConfig(memory.memoryId);
  assert.equal(after.bindings.length, 2);
  assert.equal(after.bindings.find(item => item.externalThreadId === parentId).enabled, false);
  assert.equal(after.bindings.find(item => item.id === after.primaryBindingId).externalThreadId, childId);
  assert.equal(applyBindingSuccessorDiscovery(memory.memoryId).changed, false);
});

test("linear forks keep only the newest leaf active while real branches keep every leaf", () => {
  const memory = createMemory({ label: "分支归并" });
  const sessionRoot = path.join(home, "branch-sessions");
  fs.mkdirSync(sessionRoot, { recursive: true });
  const ids = { root: "branch-root", middle: "branch-middle", left: "branch-left", right: "branch-right" };
  const write = (id, parentId, seconds) => {
    const file = path.join(sessionRoot, `rollout-${id}.jsonl`);
    fs.writeFileSync(file, `${JSON.stringify({ type: "session_meta", payload: { session_id: id, ...(parentId ? { forked_from_id: parentId } : {}) } })}\n`);
    fs.utimesSync(file, seconds, seconds);
  };
  write(ids.root, null, 1); write(ids.middle, ids.root, 2); write(ids.left, ids.middle, 3); write(ids.right, ids.middle, 4);
  applyBindingAdd(memory.memoryId, { provider: "codex", externalThreadId: ids.root, sessionRoot, mode: "primary" });

  const plan = planBindingSuccessorDiscovery(memory.memoryId);
  assert.equal(plan.topology, "branched");
  assert.deepEqual(plan.candidates.map(item => item.externalThreadId).sort(), [ids.left, ids.right]);
  assert.equal(plan.primaryLeaf.externalThreadId, ids.right);
  assert.ok(plan.supersededExternalThreadIds.includes(ids.root));
  assert.ok(plan.supersededExternalThreadIds.includes(ids.middle));

  const applied = applyBindingSuccessorDiscovery(memory.memoryId);
  const config = readBindingConfig(memory.memoryId);
  assert.equal(config.bindings.find(item => item.externalThreadId === ids.root).enabled, false);
  assert.equal(config.bindings.some(item => item.externalThreadId === ids.middle), false);
  assert.equal(config.bindings.find(item => item.externalThreadId === ids.left).enabled, true);
  assert.equal(config.bindings.find(item => item.externalThreadId === ids.right).enabled, true);
  assert.equal(config.bindings.find(item => item.id === config.primaryBindingId).externalThreadId, ids.right);
  assert.equal(applied.disabledBindingIds.length, 1);
});

test("Claude fork descendants use the same leaf consolidation policy", () => {
  const memory = createMemory({ label: "Claude 分支归并" });
  const sessionRoot = path.join(home, "claude-branch-sessions");
  fs.mkdirSync(sessionRoot, { recursive: true });
  const rootId = "claude-root", childId = "claude-child";
  fs.writeFileSync(path.join(sessionRoot, `${rootId}.jsonl`), `${JSON.stringify({ sessionId: rootId, type: "user", message: { role: "user", content: "root" } })}\n`);
  fs.writeFileSync(path.join(sessionRoot, `${childId}.jsonl`), `${JSON.stringify({ sessionId: childId, forkedFrom: { sessionId: rootId, messageUuid: "m1" }, type: "user", message: { role: "user", content: "child" } })}\n`);
  applyBindingAdd(memory.memoryId, { provider: "claude", externalThreadId: rootId, sessionRoot, mode: "primary" });

  const plan = planBindingSuccessorDiscovery(memory.memoryId);
  assert.equal(plan.topology, "linear");
  assert.deepEqual(plan.candidates.map(item => item.externalThreadId), [childId]);
  applyBindingSuccessorDiscovery(memory.memoryId);
  const config = readBindingConfig(memory.memoryId);
  assert.equal(config.bindings.find(item => item.externalThreadId === rootId).enabled, false);
  assert.equal(config.bindings.find(item => item.id === config.primaryBindingId).externalThreadId, childId);
});

test("读取旧配置不会自动绑定；显式接入后仍可切换主窗口", async t => {
  const memory = createMemory({ label: "旧记忆" });
  const sessionRoot = path.join(home, "sessions");
  fs.mkdirSync(sessionRoot, { recursive: true });
  fs.writeFileSync(path.join(sessionRoot, "rollout-old-window.jsonl"), "{}\n");
  const configFile = path.join(home, ".stone_memory", "stmem.json");
  const config = JSON.parse(fs.readFileSync(configFile, "utf8"));
  config["old-window"] = {
    memoryId: memory.memoryId,
    label: "旧记忆",
    runtime: "codex",
    purpose: "coding",
    sessionDir: sessionRoot,
  };
  fs.writeFileSync(configFile, JSON.stringify(config, null, 2));

  const server = await require("../src/web/server").startWebServer({ port: 0 });
  t.after(() => server.close());
  const endpoint = `http://127.0.0.1:${server.address().port}/api/libraries/${memory.memoryId}/bindings`;
  const before = readBindingConfig(memory.memoryId);
  const response = await fetch(endpoint);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).bindings, []);
  assert.deepEqual(readBindingConfig(memory.memoryId), before);
  applyBindingAdd(memory.memoryId, { provider: "codex", externalThreadId: "old-window", sessionRoot, mode: "primary" });
  const bindings = readBindingConfig(memory.memoryId);
  assert.equal(bindings.bindings.length, 1);
  assert.equal(bindings.primaryBindingId, bindings.bindings[0].id);
  assert.equal(bindings.bindings[0].externalThreadId, "old-window");
  assert.equal(bindings.bindings[0].enabled, true);

  fs.writeFileSync(path.join(sessionRoot, "rollout-new-window.jsonl"), "{}\n");
  const second = applyBindingAdd(memory.memoryId, {
    provider: "codex", externalThreadId: "new-window", sessionRoot, mode: "parallel",
  });
  const selected = applyBindingPrimary(memory.memoryId, second.binding.id);
  assert.equal(selected.changed, true);
  const afterPrimary = readBindingConfig(memory.memoryId);
  assert.equal(afterPrimary.primaryBindingId, second.binding.id);
  assert.equal(afterPrimary.bindings.find(item => item.id === second.binding.id).mode, "primary");
  assert.equal(afterPrimary.bindings.find(item => item.externalThreadId === "old-window").mode, "parallel");

  applyBindingState(memory.memoryId, second.binding.id, "disable");
  assert.equal(readBindingConfig(memory.memoryId).primaryBindingId, second.binding.id);
  assert.equal(resolvePrimaryBinding(memory.memoryId).id, second.binding.id);
  assert.throws(() => applyBindingState(memory.memoryId, second.binding.id, "remove"), /不能删除主 Binding/);
});

test("读取已有主窗口不会改写无窗口归属的历史用量和重建状态", async t => {
  const memory = createMemory({ label: "补旧上下文 Binding" });
  const sessionRoot = path.join(home, "backfill-sessions");
  fs.mkdirSync(sessionRoot, { recursive: true });
  fs.writeFileSync(path.join(sessionRoot, "legacy-context.jsonl"), "{}\n");
  const binding = applyBindingAdd(memory.memoryId, {
    provider: "claude", externalThreadId: "legacy-context", sessionRoot, mode: "primary",
  }).binding;

  updateContextUsage(memory.memoryId, { usedTokens: 273972, observedAt: "2026-07-15T03:04:30.520Z" });
  appendRebuildLog(memory.memoryId, { status: "completed", runtime: "claude", recentMessages: 12 });
  assert.equal(readRebuildState(memory.memoryId).contextUsage.bindingId, undefined);
  assert.equal(readRebuildState(memory.memoryId).lastCompleted.bindingId, undefined);

  const before = readRebuildState(memory.memoryId);
  const server = await require("../src/web/server").startWebServer({ port: 0 });
  t.after(() => server.close());
  const endpoint = `http://127.0.0.1:${server.address().port}/api/libraries/${memory.memoryId}/bindings`;
  const result = await fetch(endpoint);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).primaryBindingId, binding.id);
  assert.deepEqual(readRebuildState(memory.memoryId), before);
  const file = path.join(home, ".stone_memory", "memories", memory.memoryId, "bindings.json");
  fs.writeFileSync(file, "{broken");
  assert.equal((await fetch(endpoint)).ok, false);
  assert.equal(fs.readFileSync(file, "utf8"), "{broken");
});

test("adding a first primary binding associates existing unscoped state", () => {
  const memory = createMemory({ label: "先有状态后绑定" });
  const sessionRoot = path.join(home, "new-binding-sessions");
  fs.mkdirSync(sessionRoot, { recursive: true });
  fs.writeFileSync(path.join(sessionRoot, "new-primary.jsonl"), "{}\n");
  updateContextUsage(memory.memoryId, { usedTokens: 212345 });

  const binding = applyBindingAdd(memory.memoryId, {
    provider: "claude", externalThreadId: "new-primary", sessionRoot, mode: "primary",
  }).binding;

  assert.equal(readRebuildState(memory.memoryId).contextUsage.bindingId, binding.id);
  assert.equal(readRebuildState(memory.memoryId).contextUsageByBinding[binding.id].usedTokens, 212345);
});
