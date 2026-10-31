const test = require("node:test");
const assert = require("node:assert/strict");

function message(role, text, source) {
  return { role, content: [{ type: "text", text }], source };
}

function fixture(events, nodes) {
  return {
    id: "surface-fixture", seq: events.length,
    surface: { nodes, contentGeneration: 7, replaceGeneration: 2 },
    eventAt(seq) { return events[seq]; },
    deriveEventMessage(event) {
      if (["user/message", "system/message", "developer/message"].includes(event.type)) return event.data;
      if (["assistant/message", "tool/result"].includes(event.type)) return event.data.message;
      return null;
    },
  };
}

test("DSH surface plan uses full original active dates and blocks hidden-history truncation", async () => {
  const { buildDefaultSurfacePlan } = await import("../integrations/dsh/command-rebuild/surface-plan.js");
  const events = [
    { type: "user/message", seq: 0, time: Date.parse("2026-10-30T01:00:00Z"), data: message("user", "hidden user", { kind: "user" }) },
    { type: "assistant/message", seq: 1, time: Date.parse("2026-10-30T01:01:00Z"), data: { message: message("assistant", "hidden assistant", { kind: "model", provider: "p", model: "m" }) } },
    { type: "user/message", seq: 2, time: Date.parse("2026-10-30T01:02:00Z"), data: message("user", "checkpoint", { kind: "compact-checkpoint", compactionId: "c1" }) },
    { type: "user/message", seq: 3, time: Date.parse("2026-10-31T01:00:00Z"), data: message("user", "visible today", { kind: "user" }) },
  ];
  const plan = buildDefaultSurfacePlan(fixture(events, [2, 3]), { windowDays: 2, toolPairs: 0 });
  assert.deepEqual(plan.selectedDates, ["2026-10-30", "2026-10-31"]);
  assert.equal(plan.hiddenSelectedCount, 2);
  assert.equal(plan.blockers[0].code, "hidden_recovery_required");
  assert.deepEqual(plan.blockers[0].seqs, [0, 1]);
});

test("DSH surface plan keeps the configured older tool pairs by moving a balanced boundary", async () => {
  const { buildDefaultSurfacePlan } = await import("../integrations/dsh/command-rebuild/surface-plan.js");
  const toolCall = message("assistant", "", { kind: "model", provider: "p", model: "m" });
  toolCall.content = [{ type: "tool-call", id: "call-1", name: "read", input: {} }];
  const toolResult = { ...message("tool", "result", { kind: "tool", callId: "call-1" }), toolCallId: "call-1" };
  const events = [
    { type: "assistant/message", seq: 0, time: Date.parse("2026-10-30T01:00:00Z"), data: { message: toolCall } },
    { type: "tool/result", seq: 1, time: Date.parse("2026-10-30T01:01:00Z"), data: { message: toolResult } },
    { type: "user/message", seq: 2, time: Date.parse("2026-10-31T01:00:00Z"), data: message("user", "today", { kind: "user" }) },
  ];
  const noTools = buildDefaultSurfacePlan(fixture(events, [0, 1, 2]), { windowDays: 1, toolPairs: 0 });
  assert.deepEqual(noTools.range, { startSeq: 0, endSeq: 1 });
  const keepTools = buildDefaultSurfacePlan(fixture(events, [0, 1, 2]), { windowDays: 1, toolPairs: 1 });
  assert.equal(keepTools.range, null);
  assert.deepEqual(keepTools.retainedSeqs, [0, 1, 2]);
  assert.equal(keepTools.extraToolPairs, 1);
});

test("DSH surface plan rejects equal-count tool chains with mismatched call IDs", async () => {
  const { buildDefaultSurfacePlan } = await import("../integrations/dsh/command-rebuild/surface-plan.js");
  const call = message("assistant", "", { kind: "model", provider: "p", model: "m" });
  call.content = [{ type: "tool-call", id: "call-a", name: "read", arguments: "{}" }];
  const result = { ...message("tool", "result", { kind: "tool", callId: "call-b" }), toolCallId: "call-b" };
  const events = [
    { type: "assistant/message", seq: 0, time: 1, data: { message: call } },
    { type: "tool/result", seq: 1, time: 2, data: { message: result } },
    { type: "user/message", seq: 2, time: 3, data: message("user", "next", { kind: "user" }) },
  ];
  assert.throws(() => buildDefaultSurfacePlan(fixture(events, [0, 1, 2]), { windowDays: 1 }), /没有匹配调用：call-b/);
});
