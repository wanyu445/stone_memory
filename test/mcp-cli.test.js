const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { childEnvWithHome } = require("../test-support/child-env");

const root = path.resolve(__dirname, "..");
const stmem = path.join(root, "bin", "stmem");

test("stmem mcp serve exposes the Stone MCP server over stdio", t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-mcp-cli-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const input = `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })}\n`;
  const result = spawnSync(process.execPath, [stmem, "mcp", "serve"], {
    cwd: root,
    env: childEnvWithHome(home, { STMEM_SKIP_PENDING_REBUILDS: "1" }),
    input,
    encoding: "utf8",
    timeout: 10_000,
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  const responses = result.stdout.trim().split(/\r?\n/u).map(line => JSON.parse(line));
  assert.equal(responses[0].result.serverInfo.name, "stmem-mcp");
  assert.ok(responses[1].result.tools.some(tool => tool.name === "stmem_memory_bind"));
});
