"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

test("web 同时启动旧前端与新前端预览，共用同一后端接口", async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-web-next-"));
  const previous = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, STMEM_DB_PATH: process.env.STMEM_DB_PATH };
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.STMEM_DB_PATH = path.join(home, ".stone_memory", "stone-memory.db");
  const { startWebServer } = require("../src/web/server");
  const nextPort = await freePort();
  const server = await startWebServer({ port: 0, nextPort });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    fs.rmSync(home, { recursive: true, force: true });
  });
  const legacy = `http://127.0.0.1:${server.address().port}`;
  const next = `http://127.0.0.1:${nextPort}`;
  assert.equal(server.nextServer.address().port, nextPort);

  const oldPage = await (await fetch(`${legacy}/`)).text();
  const nextPage = await (await fetch(`${next}/`)).text();
  assert.doesNotMatch(oldPage, /name="stone-service"/);
  assert.equal(nextPage.match(/name="stone-service"/g)?.length, 1);
  assert.match(nextPage, /磐石记忆/);

  const sw = await fetch(`${next}/sw.js`);
  assert.equal(sw.status, 200);
  assert.equal(sw.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.equal(sw.headers.get("cache-control"), "no-store");

  const libraries = await (await fetch(`${next}/api/libraries`)).json();
  assert.ok(Array.isArray(libraries.libraries));
  const sameLibraries = await (await fetch(`${legacy}/api/libraries`)).json();
  assert.deepEqual(sameLibraries, libraries);
});
