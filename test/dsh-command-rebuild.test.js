const test = require("node:test");
const assert = require("node:assert/strict");

async function register(backend) {
  const plugin = await import("../integrations/dsh/command-rebuild/index.js");
  let command;
  const ctx = {
    commands: { register(value) { command = value; return () => {}; } },
    get(key) { assert.equal(key, "stoneRebuild"); return backend; },
    effect(factory) { const iterator = factory(); iterator.next(); iterator.next(); },
  };
  plugin.apply(ctx);
  return command;
}

test("DSH registers rebuild and reports an unconnected backend without claiming success", async () => {
  const command = await register();
  assert.equal(command.name, "rebuild");
  const result = await command.handler({ rawInput: "", signal: new AbortController().signal });
  assert.equal(result.kind, "error");
  assert.match(result.text, /后端尚未接通/);
});

test("DSH rebuild forwards the exact invoking agent and cancellation to the Stone backend", async () => {
  let received;
  const command = await register({ async rebuildDefault(request) { received = request; return { kind: "success", text: "applied" }; } });
  const agent = { session: { id: "sample-session" } };
  const signal = new AbortController().signal;
  const result = await command.handler({ agent, signal, commandId: "command-1", rawInput: " " });
  assert.equal(result.kind, "success");
  assert.deepEqual(received, { runtime: "dsh", agent, signal, sourceCommandId: "command-1" });
});

test("DSH rejects arguments and cancellation before dispatch", async () => {
  let calls = 0;
  const command = await register({ rebuildDefault() { calls++; } });
  const controller = new AbortController();
  assert.equal((await command.handler({ rawInput: "--window 3", signal: controller.signal })).kind, "error");
  controller.abort();
  assert.equal((await command.handler({ rawInput: "", signal: controller.signal })).kind, "error");
  assert.equal(calls, 0);
});

test("DSH publishes the exact current session identity for Stone MCP calls", async () => {
  const { dshMcpIdentityText, installDshMcpIdentity } = await import("../integrations/dsh/command-rebuild/index.js");
  let definition;
  installDshMcpIdentity({
    inject(services, callback) {
      assert.deepEqual(services, ["systemPrompt"]);
      callback({ systemPrompt: {
        getContextOrder(name) { assert.equal(name, "TEAM_IDENTITY"); return 42; },
        context(value) { definition = value; },
      } });
    },
  });
  assert.equal(definition.name, "stone-memory:dsh-session");
  assert.equal(definition.text({}), "");
  const text = definition.text({ agent: { session: { id: "session-current-dsh" } } });
  assert.equal(text, dshMcpIdentityText({ agent: { session: { id: "session-current-dsh" } } }));
  assert.match(text, /provider is dsh/);
  assert.match(text, /session-current-dsh/);
  assert.match(text, /Use \/rebuild, not the MCP rebuild tools/);
});

function fakeSession(events) {
  const log = [...events];
  const session = {
    id: "dsh-session-1", seq: log.length,
    surface: { nodes: log.map(event => event.seq), contentGeneration: log.length, replaceGeneration: 0 },
    eventAt(seq) { return log[seq]; },
    deriveEventMessage(event) { return event.type === "user/message" ? event.data : event.data.message; },
    append(type, data, intent) {
      const event = { type, seq: log.length, time: Date.now(), data, ...intent };
      if (intent.surfaceOp === "append") this.surface.nodes.push(event.seq);
      else {
        const start = this.surface.nodes.indexOf(intent.surfaceOp.startSeq);
        const end = this.surface.nodes.indexOf(intent.surfaceOp.endSeq);
        assert.ok(start >= 0 && end >= start);
        assert.deepEqual(intent.sourceEventSeqs, this.surface.nodes.slice(start, end + 1));
        this.surface.nodes.splice(start, end - start + 1, event.seq);
        this.surface.replaceGeneration++;
      }
      this.surface.contentGeneration++;
      log.push(event);
      this.seq = log.length;
      return event;
    },
  };
  return session;
}

function maintenanceAgent(session) {
  return {
    session, maintenanceCalls: 0,
    async runMaintenance(task) {
      this.maintenanceCalls++;
      return task(new AbortController().signal);
    },
  };
}

test("DSH backend archives, injects source-Binding retain summaries, and commits Surface Replace", async () => {
  const { createStoneRebuildBackend } = await import("../integrations/dsh/command-rebuild/stone-backend.js");
  const calls = [];
  let flushes = 0;
  const ctx = {
    get(key) {
      if (key === "sessionQuery") return {
        async readSession(id) {
          assert.equal(id, "dsh-session-1");
          return {
            session: { version: 4, id, createdAt: Date.parse("2026-10-30T00:00:00Z"), isSeeded: false },
            events: [{ type: "user/message", seq: 0, time: 2, data: { role: "user", content: [{ type: "text", text: "hello" }], source: { kind: "user" } } }],
          };
        },
      };
      if (key === "tokenMeter") return {
        measure() { return { totalTokens: 90, nodes: [{ seq: 0, tokens: 30 }, { seq: 1, tokens: 40 }] }; },
        estimateMessage() { return 12; },
      };
      if (key === "sessions") return { async flush(value) { assert.equal(value.id, "dsh-session-1"); flushes++; } };
    },
  };
  const backend = createStoneRebuildBackend(ctx, {
    async runCli(args) {
      calls.push(args);
      if (args[1] === "resolve") return JSON.stringify({ memoryId: "memory-1", bindingId: "binding-1", binding: { enabled: true }, rebuild: { windowDays: 1, keepToolPairs: 0, contextWindowTokens: 1000 } });
      if (args[0] === "sync") {
        const source = args[args.indexOf("--source") + 1];
        assert.match(require("node:fs").readFileSync(source, "utf8"), /dsh-session-1/);
        return "同步完成: incremental 读取 1 个 DSH 逻辑事件，archive +1 条，full +1 条（1 天）";
      }
      assert.deepEqual(args.slice(0, 2), ["rebuild", "--memory"]);
      return JSON.stringify({
        injectedFeelings: 2, rules: ["rule.md"], contentBytes: 128, content: "memory",
        retainAnchorContent: "<memory_context>old Claude anchor summary</memory_context>",
        blockers: [{ code: "retain_anchor_restore_required", feelingId: "old-anchor", date: "2026-10-29", message: "restore old anchor" }],
      });
    },
  });
  const surfaceEvents = [
    { type: "user/message", seq: 0, time: Date.parse("2026-10-30T00:00:00Z"), data: { role: "user", content: [{ type: "text", text: "old" }], source: { kind: "user" } } },
    { type: "assistant/message", seq: 1, time: Date.parse("2026-10-31T00:00:00Z"), data: { message: { role: "assistant", content: [{ type: "text", text: "new" }], source: { kind: "model", provider: "test", model: "test" } } } },
  ];
  const session = fakeSession(surfaceEvents);
  const agent = maintenanceAgent(session);
  const result = await backend.rebuildDefault({
    runtime: "dsh", agent, signal: new AbortController().signal,
  });
  assert.equal(result.kind, "success");
  assert.match(result.text, /统一 stmem sync/);
  assert.match(result.text, /archive \+1 条，full \+1 条/);
  assert.match(result.text, /已用 checkpoint 替换 DSH surface seq 0-0/);
  assert.match(result.text, /注入 2 条普通记忆、1 条来源 Binding 锚点摘要、1 条规则/);
  assert.match(result.text, /预算估算 72 tokens；配置上限 1000/);
  assert.equal(agent.maintenanceCalls, 1);
  assert.equal(flushes, 1);
  assert.deepEqual(session.surface.nodes, [2, 1]);
  assert.equal(session.surface.replaceGeneration, 1);
  const checkpoint = session.eventAt(2);
  assert.equal(checkpoint.type, "user/message");
  assert.deepEqual(checkpoint.surfaceOp, { op: "replace", startSeq: 0, endSeq: 0 });
  assert.deepEqual(checkpoint.sourceEventSeqs, [0]);
  assert.equal(checkpoint.data.source.kind, "stone-memory");
  assert.match(checkpoint.data.content[0].text, /old Claude anchor summary/);
  assert.match(checkpoint.data.source.contentFingerprint, /^[0-9a-f]{64}$/);
  assert.deepEqual(calls[0], ["binding", "resolve", "--provider", "dsh", "--external-thread", "dsh-session-1"]);
  assert.deepEqual(calls[1].slice(0, 5), ["sync", "--memory", "memory-1", "--binding", "binding-1"]);
  assert.deepEqual(calls[2].slice(0, 5), ["rebuild", "--memory", "memory-1", "--binding", "binding-1"]);
});

test("DSH backend keeps a possible current-session retain anchor as a hard blocker", async () => {
  const { createStoneRebuildBackend } = await import("../integrations/dsh/command-rebuild/stone-backend.js");
  const createdAt = Date.parse("2026-10-30T00:00:00Z");
  const session = fakeSession([
    { type: "user/message", seq: 0, time: createdAt, data: { role: "user", content: [{ type: "text", text: "old" }], source: { kind: "user" } } },
    { type: "assistant/message", seq: 1, time: Date.parse("2026-10-31T00:00:00Z"), data: { message: { role: "assistant", content: [{ type: "text", text: "new" }], source: { kind: "model" } } } },
  ]);
  const ctx = { get(key) {
    if (key === "sessionQuery") return { async readSession(id) { return { session: { version: 4, id, createdAt, isSeeded: false }, events: [] }; } };
    if (key === "tokenMeter") return null;
  } };
  const backend = createStoneRebuildBackend(ctx, { async runCli(args) {
    if (args[0] === "binding") return JSON.stringify({ memoryId: "memory-1", bindingId: "binding-1", binding: { enabled: true }, rebuild: { windowDays: 1, keepToolPairs: 0 } });
    if (args[0] === "sync") return "已是最新";
    return JSON.stringify({
      injectedFeelings: 0, rules: [], content: "", retainAnchorContent: "current summary",
      blockers: [{ code: "retain_anchor_restore_required", feelingId: "current-anchor", date: "2026-10-30", message: "current anchor needs original messages" }],
    });
  } });
  const result = await backend.rebuildDefault({ runtime: "dsh", agent: maintenanceAgent(session), signal: new AbortController().signal });
  assert.equal(result.kind, "error");
  assert.match(result.text, /current anchor needs original messages/);
  assert.match(result.text, /本次没有改写 DSH surface/);
  assert.equal(session.seq, 2);
  assert.deepEqual(session.surface.nodes, [0, 1]);
});

test("Stone checkpoint is replaced on repeated no-range rebuilds instead of accumulating", async () => {
  const { commitStoneSurface } = await import("../integrations/dsh/command-rebuild/stone-backend.js");
  const session = fakeSession([
    { type: "user/message", seq: 0, time: Date.now(), data: { role: "user", content: [{ type: "text", text: "recent" }], source: { kind: "user" } } },
  ]);
  let flushes = 0;
  const ctx = { get(key) { if (key === "sessions") return { async flush() { flushes++; } }; } };
  const target = { memoryId: "memory-1", bindingId: "binding-1" };
  const noRange = { range: null, shadowedSeqs: [] };
  const first = await commitStoneSurface(ctx, session, target, noRange, "first", "a".repeat(64));
  const second = await commitStoneSurface(ctx, session, target, noRange, "second", "b".repeat(64));
  assert.equal(first.action, "append");
  assert.equal(second.action, "replace");
  assert.deepEqual(second.range, { startSeq: 1, endSeq: 1 });
  assert.deepEqual(session.surface.nodes, [0, 2]);
  assert.equal(session.eventAt(1).data.content[0].text, "first");
  assert.equal(session.eventAt(2).data.content[0].text, "second");
  assert.equal(flushes, 2);
});
