"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-workbench-http-"));
process.env.HOME = sandbox;
process.env.USERPROFILE = sandbox;
const { CONFIG_PATH, getMemoryContext } = require("../../../src/config");
const { MemoryStore } = require("../../../src/storage/memory-store");
const { MiningReviewStore } = require("../../../src/services/mining-review");
const { archiveFingerprint } = require("../../../src/services/mining-state");
const { startWebServer } = require("../../../src/web/server");

test("workbench serves its canonical assets and mixes edited candidates through the real CLI before explicit adoption", async t => {
  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify({
    "memory-a": { runtime: "codex", purpose: "coding", label: "Synthetic" },
    "memory-b": { runtime: "codex", purpose: "coding", label: "Other synthetic memory" },
  }));
  const memoryId = "memory-a", date = "2026-01-02";
  const memoryDir = path.join(getMemoryContext(memoryId).root, "memory");
  const store = new MemoryStore({ memoryDir, threadId: memoryId });
  store.insertMessages([{ timestamp: `${date}T08:00:00.000Z`, sourceDate: date, role: "user", text: "Plan a walk in the garden." }]);
  store.replaceDay(date, { feelings: [{ content: "Original formal summary", importance: 3 }], features: [] });
  const reviews = new MiningReviewStore({ memoryDir, threadId: memoryId });
  const fingerprint = archiveFingerprint(store.listMessages({ date }));
  const candidate = label => reviews.createCandidate({
    date, profile: { id: label, model: label }, archiveFingerprint: fingerprint,
    feelings: [{ content: "1月2日，下午四点。计划在花园散步。", importance: 3 }],
    features: [{ content: "喜欢花园", category: "preference", importance: 3 }],
  });
  const a = candidate("synthetic-a"), b = candidate("synthetic-b");
  const server = await startWebServer({ port: 0 });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    store.close();
    fs.rmSync(sandbox, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (route, body) => {
    const response = await fetch(`${base}${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const route = "/developer-modules/extended-mining-workbench/";
  for (const asset of ["", "app.js", "styles.css", "review.js"]) {
    const response = await fetch(`${base}${route}${asset}`);
    assert.equal(response.status, 200, asset);
    assert.match(await response.text(), asset === "" ? /review-comparison/ : /review/);
  }
  const edited = "1月2日，下午四点。核对后改为沿花园的小路散步。";
  const mixed = await post("/review-lab/api/hybrid", { threadId: memoryId, date, selection: {
    feelings: [{ candidateId: a.id, index: 0, content: edited }], features: [{ candidateId: b.id, index: 0 }],
  } });
  assert.equal(mixed.status, 200, JSON.stringify(mixed.body));
  assert.equal(mixed.body.candidate.feelings[0].content, edited);
  assert.equal(mixed.body.candidate.hybrid.selectionProvenance.feelings[0].edited, true);
  assert.equal(store.listFeelings({ date })[0].content, "Original formal summary");
  assert.equal(reviews.load(a.id).feelings[0].content, a.feelings[0].content);
  const otherMemory = await post("/review-lab/api/hybrid", { threadId: "memory-b", date, selection: { feelings: [{ candidateId: a.id, index: 0 }], features: [] } });
  assert.equal(otherMemory.status, 400);
  const adopted = await post(`/review-lab/api/candidates/${mixed.body.candidate.id}/apply`, { threadId: memoryId });
  assert.equal(adopted.status, 200, JSON.stringify(adopted.body));
  assert.match(adopted.body.backup.sha256, /^[a-f0-9]{64}$/);
  assert.equal(store.listFeelings({ date })[0].content, edited);
  assert.equal(store.listFeatures({ date })[0].content, "喜欢花园");
  const pending = candidate("stale-model");
  store.insertMessages([{ timestamp: `${date}T09:00:00.000Z`, sourceDate: date, role: "user", text: "The plan changed." }]);
  const stale = await post("/review-lab/api/hybrid", { threadId: memoryId, date, selection: { feelings: [{ candidateId: pending.id, index: 0 }], features: [] } });
  assert.equal(stale.status, 400);
  assert.equal(typeof stale.body.error, "string");
  assert.equal(store.listFeelings({ date })[0].content, edited);
});
