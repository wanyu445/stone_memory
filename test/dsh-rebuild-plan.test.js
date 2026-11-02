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
  } finally { store.close(); }
  fs.writeFileSync(path.join(memory.directory, "memory", "retain-config.json"), JSON.stringify({ retain: { "retain-me": {} } }));
  writeRule(memory.memoryId, "tone.md", "保持直接、清楚。");

  const plan = buildDshMemoryPlan(memory.memoryId, { cutoffDate: "2026-10-30" });
  assert.equal(plan.summaryCandidates, 2);
  assert.equal(plan.injectedFeelings, 1);
  assert.equal(plan.retainAnchorCount, 1);
  assert.equal(plan.blockers[0].code, "retain_anchor_restore_required");
  assert.equal(plan.blockers[0].date, "2026-10-29");
  assert.ok(plan.rules.includes("tone.md"));
  assert.match(plan.content, /用户确认了 DSH 接入策略/);
  assert.doesNotMatch(plan.content, /窗口内摘要不重复注入/);
  assert.doesNotMatch(plan.content, /需要保留这段真实原文/);
  assert.match(plan.retainAnchorContent, /需要保留这段真实原文/);
  assert.match(plan.content, /保持直接、清楚/);
  assert.equal(plan.contentFingerprint.length, 64);
});
