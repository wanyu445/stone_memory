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

test("DSH surface plan keeps tool results intact regardless of keepToolPairs", async () => {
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
  assert.deepEqual(keepTools.range, { startSeq: 0, endSeq: 1 });
  assert.deepEqual(keepTools.retainedSeqs, [2]);
  assert.equal(keepTools.retainedToolPairs, 0);
  assert.deepEqual(keepTools.prunedToolResults, []);
});

test("DSH surface plan never schedules standalone tool-result replacements", async () => {
  const { buildDefaultSurfacePlan } = await import("../integrations/dsh/command-rebuild/surface-plan.js");
  const events = [{ type: "system/message", seq: 0, time: 1, data: message("system", "protected", { kind: "system" }) }];
  for (let index = 0; index < 3; index++) {
    const id = `call-${index}`;
    const call = message("assistant", "", { kind: "model" });
    call.content = [{ type: "tool-call", id, name: "read", arguments: "{}" }];
    events.push({ type: "assistant/message", seq: events.length, time: Date.parse(`2026-11-04T01:0${index * 2}:00Z`), data: { message: call } });
    const result = { ...message("tool", `large result ${index}`, { kind: "tool", callId: id }), toolCallId: id };
    events.push({ type: "tool/result", seq: events.length, time: Date.parse(`2026-11-04T01:0${index * 2 + 1}:00Z`), data: { message: result } });
  }
  events.push({ type: "user/message", seq: events.length, time: Date.parse("2026-11-04T01:10:00Z"), data: message("user", "next", { kind: "user" }) });
  const plan = buildDefaultSurfacePlan(fixture(events, events.map(event => event.seq)), { windowDays: 1, toolPairs: 1 });
  assert.equal(plan.retainedToolPairs, 3);
  assert.deepEqual(plan.prunedToolResults, []);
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

test("same-day DSH conversation has no trim range and remains fully visible", async () => {
  const { buildDefaultSurfacePlan } = await import("../integrations/dsh/command-rebuild/surface-plan.js");
  const events = [
    { type: "system/message", seq: 0, time: 1, data: message("system", "protected", { kind: "system" }) },
    { type: "user/message", seq: 1, time: Date.parse("2026-11-04T01:00:00Z"), data: message("user", "hello", { kind: "user" }) },
    { type: "assistant/message", seq: 2, time: Date.parse("2026-11-04T01:01:00Z"), data: { message: message("assistant", "hi", { kind: "model" }) } },
  ];
  const plan = buildDefaultSurfacePlan(fixture(events, [0, 1, 2]), { windowDays: 1, toolPairs: 0 });
  assert.equal(plan.range, null);
  assert.deepEqual(plan.blockers, []);
  assert.deepEqual(plan.retainedSeqs, [0, 1, 2]);
});

test("DSH runtime context snapshots are not counted as original conversation days", async () => {
  const { buildDefaultSurfacePlan } = await import("../integrations/dsh/command-rebuild/surface-plan.js");
  const events = [{ type: "user/message", seq: 0, time: Date.now(), data: message("user", "snapshot", { kind: "runtime-context" }) }];
  const plan = buildDefaultSurfacePlan(fixture(events, [0]), { windowDays: 1 });
  assert.deepEqual(plan.activeDates, []);
  assert.equal(plan.range, null);
  assert.deepEqual(plan.blockers, []);
});
