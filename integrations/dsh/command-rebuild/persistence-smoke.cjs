// Run with the installed desktop Electron in Node mode. Uses only a temporary
// persistence root and never opens the user's DSH profile.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const root = process.argv[2];
if (!root) throw new Error("Pass the installed app.asar/dsh/node_modules directory");
const { Context } = require(path.join(root, "@deepseek-ai/cordis"));
const { Session } = require(path.join(root, "@deepseek-ai/dsh-session"));
const { createUserMessage } = require(path.join(root, "@deepseek-ai/dsh-llm"));
const persistencePlugin = require(path.join(root, "@deepseek-ai/dsh-session-persistence-jsonl"));

function filesBelow(directory) {
  const output = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const child = path.join(directory, entry.name);
    if (entry.isDirectory()) output.push(...filesBelow(child));
    else output.push(child);
  }
  return output;
}

(async () => {
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "stone-dsh-persistence-"));
  const ctx = new Context();
  const persistenceFiber = ctx.plugin(persistencePlugin, { root: storageRoot, compression: "zstd" });
  try {
    await persistenceFiber.await();
    const session = Session.create("stone-persistence-smoke");
    const checkpoint = session.append("user/message", createUserMessage({
      content: [{ type: "text", text: "old checkpoint" }],
      source: { kind: "compact-checkpoint", compactionId: "smoke-compaction" },
    }), { surfaceOp: "append" });
    const event = session.append("user/message", createUserMessage({
      content: [{ type: "text", text: "temporary fixture" }],
      source: { kind: "user" },
    }), { surfaceOp: "append" });
    const writer = await ctx.sessionPersistence.create(session.header);
    await writer.append([checkpoint, event]);
    await writer.flush();
    await writer.close();

    const { buildDefaultSurfacePlan } = await import(pathToFileURL(path.join(__dirname, "surface-plan.js")).href);
    const plan = buildDefaultSurfacePlan(session, { windowDays: 1, toolPairs: 0 });
    assert.deepEqual(plan.range, { startSeq: 0, endSeq: 0 });
    assert.deepEqual(plan.retainedSeqs, [1]);
    let flushes = 0;
    const { commitStoneSurface } = await import(pathToFileURL(path.join(__dirname, "stone-backend.js")).href);
    const committed = await commitStoneSurface({
      get(name) {
        assert.equal(name, "sessions");
        return { async flush(value) { assert.equal(value, session); flushes++; } };
      },
    }, session, { memoryId: "memory-smoke", bindingId: "binding-smoke" }, plan,
    "Stone checkpoint", "f".repeat(64));
    assert.equal(committed.action, "replace");
    assert.deepEqual(session.surface.nodes, [2, 1]);
    assert.equal(session.surface.replaceGeneration, 1);
    assert.equal(session.eventAt(0), checkpoint);
    assert.equal(session.eventAt(2).data.source.kind, "stone-memory");
    assert.deepEqual(session.eventAt(2).sourceEventSeqs, [0]);
    assert.equal(flushes, 1);

    const update = await ctx.sessionPersistence.open(session.id, "write");
    await update.append([session.eventAt(2)]);
    await update.flush();
    await update.close();
    const { exportLogicalSession } = await import(pathToFileURL(path.join(__dirname, "export-session.js")).href);
    const logical = await exportLogicalSession({
      sessions: { async flush(value) { assert.equal(value, session); } },
      sessionPersistence: ctx.sessionPersistence,
    }, session, new AbortController().signal);
    const rows = logical.trim().split("\n").map(JSON.parse);
    assert.equal(rows[0].id, session.id);
    assert.equal(rows[1].seq, 0);
    assert.equal(rows[1].type, "user/message");
    assert.equal(rows[2].seq, 1);
    assert.equal(rows[3].seq, 2);
    assert.deepEqual(rows[3].surfaceOp, { op: "replace", startSeq: 0, endSeq: 0 });
    assert.ok(filesBelow(storageRoot).some(file => file.endsWith("session.v4.jsonl.zstd")));
    console.log("DSH_REAL_SURFACE_REPLACE_PERSISTENCE_OK");
  } finally {
    await persistenceFiber.dispose();
    fs.rmSync(storageRoot, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
