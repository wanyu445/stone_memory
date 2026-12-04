const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("DSH allowlist defaults to daily tools and rejects unknown tool names", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-dsh-tools-"));
  try {
    const code = `const p=require('./src/mcp/dsh-tool-policy');
      const assert=require('node:assert/strict');
      assert(p.readPolicy().includes('memory_archive_context'));
      assert(!p.readPolicy().includes('stmem_memory_rebuild'));
      assert.throws(()=>p.writePolicy(['unknown_tool']),/INVALID_TOOL_ALLOWLIST/);
      assert.deepEqual(p.writePolicy(['stmem_memory_status']),['stmem_memory_status']);`;
    const result = spawnSync(process.execPath, ["-e", code], {
      cwd: path.join(__dirname, ".."), env: { ...process.env, DSH_HOME: home }, encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test("DSH tool CLI validates and applies without touching the real profile", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-dsh-cli-"));
  const cli = path.join(__dirname, "..", "bin", "stmem");
  const run = (args, input) => spawnSync(process.execPath, [cli, "dsh", "tools", ...args], {
    env: { ...process.env, DSH_HOME: home }, input, encoding: "utf8",
  });
  try {
    const payload = JSON.stringify({ allowedTools: ["stmem_memory_search"] });
    assert.equal(run(["--validate"], payload).status, 0);
    assert.equal(fs.existsSync(path.join(home, "stone-tools.json")), false);
    assert.equal(run(["--apply"], payload).status, 0);
    assert.deepEqual(JSON.parse(run([]).stdout).allowedTools, ["stmem_memory_search"]);
    assert.notEqual(run(["--apply"], JSON.stringify({ allowedTools: ["invalid"] })).status, 0);
    assert.deepEqual(JSON.parse(run([]).stdout).allowedTools, ["stmem_memory_search"]);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test("DSH first context CLI persists one replaceable session value", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-dsh-context-"));
  const cli = path.join(__dirname, "..", "bin", "stmem");
  const sessionId = "session-test-1";
  const run = content => spawnSync(process.execPath, [cli, "dsh", "context", "set"], {
    env: { ...process.env, DSH_HOME: home },
    input: JSON.stringify({ sessionId, memoryId: "memory-1", bindingId: "binding-1", content }), encoding: "utf8",
  });
  try {
    assert.equal(run("人设 v1").status, 0);
    assert.equal(run("人设 v2").status, 0);
    const target = path.join(home, "stone-context", `${sessionId}.json`);
    assert.equal(fs.statSync(target).mode & 0o777, 0o600);
    assert.equal(JSON.parse(fs.readFileSync(target, "utf8")).content, "人设 v2");
    const cleared = spawnSync(process.execPath, [cli, "dsh", "context", "clear", sessionId], {
      env: { ...process.env, DSH_HOME: home }, encoding: "utf8",
    });
    assert.equal(cleared.status, 0);
    assert.equal(fs.existsSync(target), false);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
