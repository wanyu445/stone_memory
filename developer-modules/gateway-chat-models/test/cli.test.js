"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../../..");
const cli = path.join(root, "bin", "stmem");

test("formal stmem module CLI saves a provider without returning its key", t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "gateway-chat-cli-"));
  assert.ok(path.resolve(home).startsWith(path.resolve(os.tmpdir()) + path.sep));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  const call = args => spawnSync(process.execPath, [cli, ...args], { cwd: root, env, encoding: "utf8" });
  const created = call(["memory", "create", "--name", "Synthetic gateway memory"]);
  assert.equal(created.status, 0, created.stderr);
  const memoryId = JSON.parse(created.stdout).memory.memoryId;
  const before = call(["module", "gateway-chat-models", "list", "--memory", memoryId]);
  assert.equal(before.status, 0, before.stderr);
  assert.equal(JSON.parse(before.stdout).providers.length, 0);

  const batch = path.join(home, "provider-batch.json");
  fs.writeFileSync(batch, JSON.stringify({ expectedRevision: 0, label: "Synthetic",
    baseUrl: "https://example.test/v1", apiKey: "synthetic-secret-never-print" }), { mode: 0o600 });
  const saved = call(["module", "gateway-chat-models", "save-provider", "--memory", memoryId, "--batch-file", batch]);
  assert.equal(saved.status, 0, saved.stderr);
  assert.equal(saved.stdout.includes("synthetic-secret-never-print"), false);
  assert.equal(saved.stderr.includes("synthetic-secret-never-print"), false);
  assert.equal(JSON.parse(saved.stdout).providers[0].hasApiKey, true);
  const again = call(["module", "gateway-chat-models", "list", "--memory", memoryId]);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(JSON.parse(again.stdout).providers.length, 1);
  fs.writeFileSync(batch, JSON.stringify({ expectedRevision: 1,
    providerId: JSON.parse(saved.stdout).providers[0].id, code: "synthetic-model" }), { mode: 0o600 });
  const model = call(["module", "gateway-chat-models", "save-model", "--memory", memoryId, "--batch-file", batch]);
  assert.equal(model.status, 0, model.stderr);
  fs.writeFileSync(batch, JSON.stringify({ expectedRevision: 2,
    modelId: JSON.parse(model.stdout).models[0].id }), { mode: 0o600 });
  const selected = call(["module", "gateway-chat-models", "select-model", "--memory", memoryId, "--batch-file", batch]);
  assert.equal(selected.status, 0, selected.stderr);
  const bridge = spawnSync(process.execPath,
    [path.join(root, "developer-modules/gateway-chat-models/backend/private-resolve.js"), memoryId],
    { cwd: root, env, encoding: "utf8" });
  assert.equal(bridge.status, 0, bridge.stderr);
  const resolved = JSON.parse(bridge.stdout);
  assert.equal(resolved.model, "synthetic-model");
  assert.equal(resolved.apiKey, "synthetic-secret-never-print");
});
