const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const originalHome = process.env.HOME;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-dsh-plan-"));
process.env.HOME = home;

const { createMemory } = require("../src/services/memory-setup");
const { MemoryStore } = require("../src/storage/memory-store");
const { writeRule } = require("../src/services/rule-store");
const { buildDshMemoryPlan } = require("../src/services/dsh-rebuild-plan");
const { retainPreviewPayload } = require("../src/web/routes/memory");

test.after(() => {
  process.env.HOME = originalHome;
  fs.rmSync(home, { recursive: true, force: true });
});

test("DSH host plan reuses Stone hidden filtering, rules and retain-anchor safety", () => {
  const memory = createMemory({ label: "DSH plan" });
  const store = new MemoryStore({ memoryDir: path.join(memory.directory, "memory"), threadId: memory.memoryId });
  try {
    store.replaceDay("2026-10-29", { feelings: [
      { id: "inject-me", content: "10月29日上午，用户确认了 DSH 接入策略。", importance: 3 },
      { id: "retain-me", content: "10月29日下午，需要保留这段真实原文。", importance: 4 },
    ] });
    store.replaceDay("2026-10-30", { feelings: [
      { id: "in-window", content: "10月30日上午，窗口内摘要不重复注入。", importance: 3 },
    ] });
    store.insertMessages([
      { timestamp: "2026-10-28T23:59:00.000Z", sourceDate: "2026-10-28", role: "user", text: "这是跨日但仍在锚点窗口里的原话。" },
      { timestamp: "2026-10-29T06:55:00.000Z", sourceDate: "2026-10-29", role: "user", text: "这是需要保留的用户原话。" },
      { timestamp: "2026-10-29T06:56:00.000Z", sourceDate: "2026-10-29", role: "assistant", text: "这是需要保留的助手原话。" },
    ]);
  } finally { store.close(); }
  fs.writeFileSync(path.join(memory.directory, "memory", "retain-config.json"), JSON.stringify({ retain: {
    "retain-me": { startUtc:"2026-10-28T23:00:00.000Z", endUtc:"2026-10-29T07:00:00.000Z" },
  } }));
  writeRule(memory.memoryId, "tone.md", "保持直接、清楚。");

  const plan = buildDshMemoryPlan(memory.memoryId, { cutoffDate: "2026-10-30" });
  const webPreview = retainPreviewPayload(memory.memoryId, "retain-me");
  assert.equal(plan.summaryCandidates, 2);
  assert.equal(plan.injectedFeelings, 1);
  assert.equal(plan.retainAnchorCount, 1);
  assert.deepEqual(plan.blockers, []);
  assert.ok(plan.rules.includes("tone.md"));
  assert.match(plan.content, /用户确认了 DSH 接入策略/);
  assert.doesNotMatch(plan.content, /窗口内摘要不重复注入/);
  assert.doesNotMatch(plan.content, /需要保留这段真实原文/);
  assert.match(plan.content, /stone_memory_retained_originals/);
  assert.match(plan.content, /这是跨日但仍在锚点窗口里的原话/);
  assert.match(plan.content, /这是需要保留的用户原话/);
  assert.match(plan.content, /这是需要保留的助手原话/);
  assert.equal(plan.retainedMessages, 3);
  assert.equal(webPreview.rows.filter(row => row.selected).length, plan.retainedMessages);
  assert.equal(webPreview.rows.some(row => row.sourceDate === "2026-10-28" && row.selected), true);
  assert.match(plan.content, /保持直接、清楚/);
  assert.equal(plan.contentFingerprint.length, 64);
});

test("DSH host plan injects persona rules with no feelings or dialogue", () => {
  const memory = createMemory({ label: "DSH persona only" });
  writeRule(memory.memoryId, "persona.md", "你是石头君。");
  const plan = buildDshMemoryPlan(memory.memoryId, { cutoffDate: "9999-12-31" });
  assert.equal(plan.injectedFeelings, 0);
  assert.equal(plan.retainedMessages, 0);
  assert.deepEqual(plan.blockers, []);
  assert.match(plan.content, /你是石头君/);
});
