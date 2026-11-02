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

test("DSH backend resolves the invoking session and archives through the formal CLI without claiming rebuild", async () => {
  const { createStoneRebuildBackend } = await import("../integrations/dsh/command-rebuild/stone-backend.js");
  const calls = [];
  const ctx = {
    get(key) {
      if (key === "sessionQuery") return {
        async readSession(id) {
          assert.equal(id, "dsh-session-1");
          return {
            session: { version: 4, id, createdAt: 1, isSeeded: false },
            events: [{ type: "user/message", seq: 0, time: 2, data: { role: "user", content: [{ type: "text", text: "hello" }], source: { kind: "user" } } }],
          };
        },
      };
      if (key === "tokenMeter") return {
        measure() { return { totalTokens: 90, nodes: [{ seq: 0, tokens: 30 }, { seq: 1, tokens: 40 }] }; },
        estimateMessage() { return 12; },
      };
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
      return JSON.stringify({ injectedFeelings: 2, rules: ["rule.md"], contentBytes: 128, blockers: [], content: "memory" });
    },
  });
  const surfaceEvents = [
    { type: "user/message", seq: 0, time: Date.parse("2026-10-30T00:00:00Z"), data: { role: "user", content: [{ type: "text", text: "old" }], source: { kind: "user" } } },
    { type: "assistant/message", seq: 1, time: Date.parse("2026-10-31T00:00:00Z"), data: { message: { role: "assistant", content: [{ type: "text", text: "new" }], source: { kind: "model", provider: "test", model: "test" } } } },
  ];
  const session = {
    id: "dsh-session-1", seq: surfaceEvents.length,
    surface: { nodes: [0, 1], contentGeneration: 2, replaceGeneration: 0 },
    eventAt(seq) { return surfaceEvents[seq]; },
    deriveEventMessage(event) { return event.type === "user/message" ? event.data : event.data.message; },
  };
  const result = await backend.rebuildDefault({
    runtime: "dsh", agent: { session }, signal: new AbortController().signal,
  });
  assert.equal(result.kind, "error");
  assert.match(result.text, /统一 stmem sync/);
  assert.match(result.text, /archive \+1 条，full \+1 条/);
  assert.match(result.text, /本次没有重建模型上下文/);
  assert.match(result.text, /替换 surface seq 0-0/);
  assert.match(result.text, /注入 2 条记忆、1 条规则/);
  assert.match(result.text, /预算估算 72 tokens；配置上限 1000/);
  assert.deepEqual(calls[0], ["binding", "resolve", "--provider", "dsh", "--external-thread", "dsh-session-1"]);
  assert.deepEqual(calls[1].slice(0, 5), ["sync", "--memory", "memory-1", "--binding", "binding-1"]);
  assert.deepEqual(calls[2].slice(0, 5), ["rebuild", "--memory", "memory-1", "--binding", "binding-1"]);
});
