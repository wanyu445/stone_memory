const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

test("DSH capture re-reads a trusted snapshot and forwards it through unified stmem sync", async () => {
  const { createDshArchiveCapture, createStoneArchiveBackend } = await import("../integrations/dsh/command-rebuild/archive-capture.js");
  const calls = [];
  const backend = createStoneArchiveBackend({
    bindingCacheMs: 0,
    async runCli(args) {
      calls.push(args);
      if (args[0] === "binding") return JSON.stringify({
        memoryId: "memory-1", bindingId: "binding-1", archiveSyncEnabled: true,
        binding: { enabled: true, mode: "primary" },
      });
      assert.equal(args[0], "sync");
      const source = args[args.indexOf("--source") + 1];
      const lines = fs.readFileSync(source, "utf8").trim().split("\n").map(JSON.parse);
      assert.equal(lines[0].id, "session-1");
      assert.equal(lines[1].seq, 0);
      return "同步完成";
    },
  });
  let reads = 0;
  const capture = createDshArchiveCapture({
    debounceMs: 60_000,
    async readSession(id) {
      reads++;
      return {
        session: { version: 4, id, createdAt: 1, isSeeded: false },
        events: [{ seq: 0, time: 2, type: "turn/start", data: {} }],
      };
    },
    syncSnapshot: (id, snapshot) => backend.syncSnapshot(id, snapshot),
  });
  capture.schedule("session-1");
  await capture.flush("session-1");
  assert.equal(reads, 1);
  assert.deepEqual(calls[0], ["binding", "resolve", "--provider", "dsh", "--external-thread", "session-1"]);
  assert.deepEqual(calls[1].slice(0, 5), ["sync", "--memory", "memory-1", "--binding", "binding-1"]);
  await capture.dispose();
});

test("DSH capture does not archive an unbound or automation-disabled session", async () => {
  const { createStoneArchiveBackend } = await import("../integrations/dsh/command-rebuild/archive-capture.js");
  const snapshot = { session: { version: 4, id: "s", createdAt: 1, isSeeded: false }, events: [] };
  const unbound = createStoneArchiveBackend({ async runCli() {
    const error = new Error("not bound"); error.stderr = "当前 dsh session 尚未绑定 Stone Memory：s"; throw error;
  } });
  assert.equal((await unbound.syncSnapshot("s", snapshot)).status, "unbound");
  let calls = 0;
  const disabled = createStoneArchiveBackend({ async runCli(args) {
    calls++;
    if (args[0] === "binding") return JSON.stringify({ memoryId: "m", bindingId: "b", archiveSyncEnabled: false, binding: { enabled: true } });
    throw new Error("must not sync");
  } });
  assert.equal((await disabled.syncSnapshot("s", snapshot)).status, "automation-off");
  assert.equal(calls, 1);
});

test("DSH capture keeps a failed session dirty and retries it on the next flush", async () => {
  const { createDshArchiveCapture } = await import("../integrations/dsh/command-rebuild/archive-capture.js");
  let reads = 0;
  let syncs = 0;
  const errors = [];
  const capture = createDshArchiveCapture({
    debounceMs: 60_000,
    async readSession(id) {
      reads++;
      return { session: { version: 4, id, createdAt: 1, isSeeded: false }, events: [] };
    },
    async syncSnapshot() {
      syncs++;
      if (syncs === 1) throw new Error("temporary failure");
    },
    onError(id, error) { errors.push([id, error.message]); },
  });
  capture.schedule("retry-session");
  await capture.flush("retry-session");
  assert.deepEqual(errors, [["retry-session", "temporary failure"]]);
  await capture.flush("retry-session");
  assert.equal(reads, 2);
  assert.equal(syncs, 2);
  await capture.dispose();
});

test("DSH host wiring subscribes to session events and awaits the turn-end flush", async () => {
  const { installDshArchiveCapture } = await import("../integrations/dsh/command-rebuild/archive-capture.js");
  const handlers = new Map();
  const calls = [];
  let disposeCapture;
  const scoped = {
    sessionQuery: {
      async listSessions() { return []; },
      async readSession(id) {
        return {
          session: { version: 4, id, createdAt: 1, isSeeded: false },
          events: [{ seq: 0, time: 2, type: "user/message", data: { role: "user", content: [{ type: "text", text: "hello" }], source: { kind: "user" } } }],
        };
      },
    },
    on(name, handler) { handlers.set(name, handler); return () => handlers.delete(name); },
    effect(factory) { disposeCapture = factory(); },
  };
  const ctx = {
    inject(dependencies, setup) {
      assert.deepEqual(dependencies, ["sessionQuery"]);
      setup(scoped);
    },
  };
  installDshArchiveCapture(ctx, {
    archiveDebounceMs: 60_000,
    async runCli(args) {
      calls.push(args);
      if (args[0] === "binding") return JSON.stringify({
        memoryId: "memory-1", bindingId: "binding-1", archiveSyncEnabled: true,
        binding: { enabled: true, mode: "primary" },
      });
      return "同步完成";
    },
  });
  assert.ok(handlers.has("session/event"));
  assert.ok(handlers.has("agent/turn-stopping"));
  handlers.get("session/event")({ id: "live-session" }, { type: "assistant/message", seq: 1 });
  await handlers.get("agent/turn-stopping")({ agent: { session: { id: "live-session" } } });
  assert.deepEqual(calls[0], ["binding", "resolve", "--provider", "dsh", "--external-thread", "live-session"]);
  assert.deepEqual(calls[1].slice(0, 5), ["sync", "--memory", "memory-1", "--binding", "binding-1"]);
  await disposeCapture();
});

test("DSH host wiring aborts startup backfill when its Cordis scope is disposed", async () => {
  const { installDshArchiveCapture } = await import("../integrations/dsh/command-rebuild/archive-capture.js");
  let resolveSessions;
  let startupSignal;
  let reads = 0;
  let disposeCapture;
  const scoped = {
    sessionQuery: {
      listSessions(signal) {
        startupSignal = signal;
        return new Promise(resolve => { resolveSessions = resolve; });
      },
      async readSession() {
        reads++;
        throw new Error("disposed startup backfill must not read a session");
      },
    },
    on() { return () => {}; },
    effect(factory) { disposeCapture = factory(); },
  };
  installDshArchiveCapture({ inject(_dependencies, setup) { setup(scoped); } });
  assert.equal(startupSignal.aborted, false);
  await disposeCapture();
  assert.equal(startupSignal.aborted, true);
  resolveSessions([{ live: true, header: { id: "late-session" } }]);
  await Promise.resolve();
  assert.equal(reads, 0);
});
