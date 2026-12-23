"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../../..");
const cli = path.join(root, "bin", "stmem");

test("Web module bridge lists, saves and hides credentials for a synthetic memory", async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "gateway-chat-web-"));
  assert.ok(path.resolve(home).startsWith(path.resolve(os.tmpdir()) + path.sep));
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  const created = spawnSync(process.execPath, [cli, "memory", "create", "--name", "Synthetic web memory"],
    { cwd: root, env, encoding: "utf8" });
  assert.equal(created.status, 0, created.stderr);
  const memoryId = JSON.parse(created.stdout).memory.memoryId;
  const serverFile = path.join(root, "src", "web", "server.js");
  const child = spawn(process.execPath, ["-e", `require(${JSON.stringify(serverFile)}).startWebServer({host:"127.0.0.1",port:0}).then(server=>process.send(server.address().port));`], {
    cwd: root, env, stdio: ["ignore", "ignore", "pipe", "ipc"], windowsHide: true,
  });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const stopped = new Promise(resolve => child.once("exit", resolve));
      child.kill();
      await stopped;
    }
    fs.rmSync(home, { recursive: true, force: true });
  });
  const port = await new Promise((resolve, reject) => {
    child.once("message", resolve);
    child.once("error", reject);
    child.once("exit", code => reject(new Error(`Web exited ${code}: ${stderr}`)));
  });
  const base = `http://127.0.0.1:${port}`;
  const modules = await (await fetch(base + "/api/developer-modules")).json();
  const module = modules.modules.find(row => row.id === "gateway-chat-models");
  assert.equal(module.settingsPlacement, "memory");
  assert.equal(module.settingsVisibilityCommand, "status");
  const page = await fetch(base + module.entry + `?threadId=${encodeURIComponent(memoryId)}`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /stone-module-page/u);

  const endpoint = action => `${base}/api/developer-modules/gateway-chat-models/commands/${action}?thread=${encodeURIComponent(memoryId)}`;
  const initial = await (await fetch(endpoint("status"))).json();
  assert.equal(initial.enabled, false);
  assert.equal(initial.visible, true);
  const saved = await fetch(endpoint("save-provider"), { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ expectedRevision: 0, label: "Synthetic", baseUrl: "https://example.test/v1", apiKey: "web-secret-never-return" }) });
  const savedText = await saved.text();
  assert.equal(saved.status, 200, savedText);
  const result = JSON.parse(savedText);
  assert.equal(JSON.stringify(result).includes("web-secret-never-return"), false);
  const listed = await (await fetch(endpoint("list"))).json();
  assert.equal(listed.providers.length, 1);
  assert.equal(listed.enabled, false);
  assert.equal(JSON.stringify(listed).includes("web-secret-never-return"), false);
});
