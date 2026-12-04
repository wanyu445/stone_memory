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
  const definitions = [];
  installDshMcpIdentity({
    inject(services, callback) {
      assert.deepEqual(services, ["systemPrompt"]);
      callback({ systemPrompt: {
        getContextOrder(name) { assert.equal(name, "TEAM_IDENTITY"); return 42; },
        context(value) { definitions.push(value); },
      } });
    },
  });
  const definition = definitions.find(value => value.name === "stone-memory:dsh-session");
  assert.equal(definition.name, "stone-memory:dsh-session");
  assert.ok(definitions.some(value => value.name === "stone-memory:rebuilt-context"));
  assert.equal(definition.text({}), "");
  const text = definition.text({ agent: { session: { id: "session-current-dsh" } } });
  assert.equal(text, dshMcpIdentityText({ agent: { session: { id: "session-current-dsh" } } }));
  assert.match(text, /provider is dsh/);
  assert.match(text, /session-current-dsh/);
  assert.match(text, /Use \/rebuild, not the MCP rebuild tools/);
});

test("DSH rebuilt context is binding scoped and suppressed by a visible checkpoint", async () => {
  const { dshRebuiltContextText } = await import("../integrations/dsh/command-rebuild/index.js");
  const events = [];
  const session = fakeSession(events);
  const options = {
    read(id) { assert.equal(id, session.id); return { memoryId: "memory-1", bindingId: "binding-1", content: "人设和记忆" }; },
    resolve() { return { memoryId: "memory-1", bindingId: "binding-1", binding: { provider: "dsh" } }; },
  };
  assert.equal(dshRebuiltContextText({ agent: { session } }, options), "人设和记忆");
  assert.equal(dshRebuiltContextText({ agent: { session } }, {
    ...options, resolve() { return { memoryId: "other", bindingId: "binding-1", binding: { provider: "dsh" } }; },
  }), "");
  session.append("user/message", {
    role: "user", content: [{ type: "text", text: "old checkpoint" }], source: { kind: "stone-memory" },
  }, { surfaceOp: "append" });
  assert.equal(dshRebuiltContextText({ agent: { session } }, options), "");
});

test("empty DSH session rebuild saves a first context without appending a surface node", async () => {
  const { createStoneRebuildBackend } = await import("../integrations/dsh/command-rebuild/stone-backend.js");
  const session = fakeSession([]);
  let stored;
  const calls = [];
  const backend = createStoneRebuildBackend({ get(key) {
    if (key === "sessionQuery") return { async readSession() { return { session: { version: 4, id: session.id }, events: [] }; } };
    return null;
  } }, { async runCli(args, _signal, input) {
    calls.push(args);
    if (args[0] === "binding") return JSON.stringify({ memoryId: "memory-1", bindingId: "binding-1", rebuild: { windowDays: 1, keepToolPairs: 0 } });
    if (args[0] === "sync") return "已是最新";
    if (args[0] === "rebuild") {
      assert.equal(args[args.indexOf("--cutoff") + 1], "9999-12-31");
      return JSON.stringify({ content: "<!-- stmem-rule: persona -->\n人设", injectedFeelings: 0, retainedMessages: 0, rules: ["persona"] });
    }
    assert.deepEqual(args, ["dsh", "context", "set"]);
    stored = JSON.parse(input);
    return "{}";
  } });
  for (let repeat = 0; repeat < 2; repeat++) {
    const result = await backend.rebuildDefault({ runtime: "dsh", agent: maintenanceAgent(session), signal: new AbortController().signal });
    assert.equal(result.kind, "success", result.text);
    assert.match(result.text, /下一轮对话生效/);
    assert.equal(session.seq, 0);
    assert.deepEqual(session.surface.nodes, []);
  }
  assert.equal(stored.content, "<!-- stmem-rule: persona -->\n人设");
  assert.equal(calls.filter(args => args[0] === "dsh").length, 2);
});

test("repeating a dynamic-context rebuild does not add the same memory to budget twice", async () => {
  const { createStoneRebuildBackend } = await import("../integrations/dsh/command-rebuild/stone-backend.js");
  const session = fakeSession([{
    type: "user/message", seq: 0, time: Date.now(), surfaceOp: "append",
    data: { role: "user", content: [{ type: "text", text: "memory" }], source: {
      kind: "runtime-context", form: "snapshot", sections: [{ name: "stone-memory:rebuilt-context", text: "memory" }],
    } },
  }]);
  const backend = createStoneRebuildBackend({ get(key) {
    if (key === "sessionQuery") return { async readSession() { return { session: { version: 4, id: session.id }, events: [] }; } };
    if (key === "tokenMeter") return { measure() { return { totalTokens: 100, nodes: [{ seq: 0, tokens: 80 }] }; }, estimateMessage() { return 80; } };
    return null;
  } }, { async runCli(args) {
    if (args[0] === "binding") return JSON.stringify({ memoryId: "memory-1", bindingId: "binding-1", rebuild: { windowDays: 1, keepToolPairs: 0, contextWindowTokens: 1000 } });
    if (args[0] === "sync") return "已是最新";
    if (args[0] === "rebuild") return JSON.stringify({ content: "memory", injectedFeelings: 1, retainedMessages: 0, rules: [], blockers: [] });
    return "{}";
  } });
  const result = await backend.rebuildDefault({ runtime: "dsh", agent: maintenanceAgent(session), signal: new AbortController().signal });
  assert.equal(result.kind, "success", result.text);
  assert.match(result.text, /预算估算 100 tokens/);
  assert.equal(session.seq, 1);
});

test("DSH CLI runner passes context JSON to stdin and finishes", { timeout: 5000 }, async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { execStone } = await import("../integrations/dsh/command-rebuild/stone-backend.js");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-dsh-runner-"));
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  try {
    const payload = { sessionId: "session-runner-test", memoryId: "memory-1", bindingId: "binding-1", content: "人设" };
    const output = await execStone(process.execPath, [path.join(__dirname, "..", "bin", "stmem")],
      ["dsh", "context", "set"], new AbortController().signal, JSON.stringify(payload));
    assert.equal(JSON.parse(output).contentBytes, Buffer.byteLength("人设"));
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  }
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
      if (args[1] === "resolve") return JSON.stringify({ memoryId: "memory-1", bindingId: "binding-1", binding: { enabled: true }, rebuild: { windowDays: 1, keepToolPairs: 0, contextWindowTokens: 1000, mcpRebuildDefaultsEnabled: true, mcpSummaryLimit: 25, mcpMinImportance: 4 } });
      if (args[0] === "sync") {
        const source = args[args.indexOf("--source") + 1];
        assert.match(require("node:fs").readFileSync(source, "utf8"), /dsh-session-1/);
        return "同步完成: incremental 读取 1 个 DSH 逻辑事件，archive +1 条，full +1 条（1 天）";
      }
      if (args[0] === "dsh") return "{}";
      assert.deepEqual(args.slice(0, 2), ["rebuild", "--memory"]);
      return JSON.stringify({
        injectedFeelings: 2, rules: ["rule.md"], contentBytes: 128, content: "memory",
        retainedMessages: 2, blockers: [],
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
  assert.match(result.text, /注入 2 条普通记忆、2 条 retainOriginal 原始消息、1 条规则/);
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
  assert.match(checkpoint.data.content[0].text, /memory/);
  assert.match(checkpoint.data.source.contentFingerprint, /^[0-9a-f]{64}$/);
  assert.deepEqual(calls[0], ["binding", "resolve", "--provider", "dsh", "--external-thread", "dsh-session-1"]);
  assert.deepEqual(calls[1].slice(0, 5), ["sync", "--memory", "memory-1", "--binding", "binding-1"]);
  assert.deepEqual(calls[2].slice(0, 5), ["rebuild", "--memory", "memory-1", "--binding", "binding-1"]);
  assert.equal(calls[2][calls[2].indexOf("--summary-limit") + 1], "25");
  assert.equal(calls[2][calls[2].indexOf("--min-importance") + 1], "4");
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
      injectedFeelings: 0, rules: [], content: "",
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

test("Stone checkpoint commit rejects a no-range plan instead of appending", async () => {
  const { commitStoneSurface } = await import("../integrations/dsh/command-rebuild/stone-backend.js");
  const session = fakeSession([
    { type: "user/message", seq: 0, time: Date.now(), data: { role: "user", content: [{ type: "text", text: "recent" }], source: { kind: "user" } } },
  ]);
  const ctx = { get() {} };
  const target = { memoryId: "memory-1", bindingId: "binding-1" };
  const noRange = { range: null, shadowedSeqs: [] };
  await assert.rejects(
    commitStoneSurface(ctx, session, target, noRange, "first", "a".repeat(64)),
    /只允许 Surface Replace/,
  );
  assert.deepEqual(session.surface.nodes, [0]);
  assert.equal(session.seq, 1);
});
