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
    const { buildDefaultSurfacePlan } = await import(pathToFileURL(path.join(__dirname, "surface-plan.js")).href);
    const plan = buildDefaultSurfacePlan(session, { windowDays: 1, toolPairs: 0 });
    assert.deepEqual(plan.range, { startSeq: 0, endSeq: 0 });
    assert.deepEqual(plan.retainedSeqs, [1]);
    assert.ok(filesBelow(storageRoot).some(file => file.endsWith("session.v4.jsonl.zstd")));
    console.log("DSH_REAL_PERSISTENCE_EXPORT_OK");
  } finally {
    await persistenceFiber.dispose();
    fs.rmSync(storageRoot, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
