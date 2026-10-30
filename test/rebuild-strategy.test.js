const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { getRebuildStrategy, resolveRebuildRuntime } = require("../src/services/rebuild-strategy");
const { checkIntegrityFile, repairIntegrityFile, conversationDates, trimRows } = require("../src/services/rebuild-workbench");
const { buildMcpRebuildPreviewArgs, buildMcpRebuildExecuteArgs } = require("../src/services/mcp-rebuild-preview");
const { parseRebuildDryRun } = require("../src/services/rebuild-dry-run");

test("target Binding wins over memory default, but explicit conflicting runtime is rejected", () => {
  assert.equal(resolveRebuildRuntime({ binding: { provider: "codex" }, configuredRuntime: "claude" }), "codex");
  assert.equal(resolveRebuildRuntime({ runtime: "codex", binding: { provider: "codex" }, configuredRuntime: "claude" }), "codex");
  assert.throws(() => resolveRebuildRuntime({ runtime: "claude", binding: { provider: "codex" } }), /不一致/);
  assert.throws(() => resolveRebuildRuntime({ binding: {}, configuredRuntime: "claude" }), /运行时|provider/);
});

test("unknown and missing runtimes cannot fall through to Claude at any rebuild boundary", () => {
  for (const runtime of [undefined, "", "dsh", "typo", "constructor", "__proto__"]) {
    const unsupported = { code: "UNSUPPORTED_REBUILD_RUNTIME" };
    assert.throws(() => getRebuildStrategy(runtime), unsupported);
    assert.throws(() => conversationDates([], runtime), unsupported);
    assert.throws(() => trimRows([], runtime, new Set(), new Set()), unsupported);
    assert.throws(() => checkIntegrityFile("/not-a-real-session", runtime), unsupported);
    assert.throws(() => parseRebuildDryRun("[rebuild] Claude-looking text", runtime), unsupported);
    assert.throws(() => buildMcpRebuildPreviewArgs("/bin/stmem", { threadId: "memory", runtime }), unsupported);
    assert.throws(() => buildMcpRebuildExecuteArgs("/bin/stmem", { threadId: "memory", runtime }), unsupported);
  }
});

test("unsupported repair rejects before creating a backup or rewriting a file", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-strategy-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "session.jsonl");
  const original = '{"type":"unknown"}\n';
  fs.writeFileSync(file, original);
  assert.throws(() => repairIntegrityFile(file, "dsh"), { code: "UNSUPPORTED_REBUILD_RUNTIME" });
  assert.equal(fs.readFileSync(file, "utf8"), original);
  assert.deepEqual(fs.readdirSync(dir), ["session.jsonl"]);
});

test("MCP carries explicit runtime and preserves each platform execution policy", () => {
  for (const [runtime, flag] of [["claude", "--queue"], ["codex", "--apply"]]) {
    const args = buildMcpRebuildExecuteArgs("/bin/stmem", { threadId: "memory", bindingId: "target", runtime });
    assert.equal(args[args.indexOf("--runtime") + 1], runtime);
    assert.equal(args[args.indexOf("--binding") + 1], "target");
    assert.equal(args.at(-1), flag);
  }
});
