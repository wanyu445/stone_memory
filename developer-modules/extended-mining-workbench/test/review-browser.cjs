"use strict";

// Optional browser acceptance: install Playwright outside the production app.
// Model calls are synthetic; mixing, refresh, adoption and backup use the real API/CLI.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
test("browser review acceptance (synthetic model responses)", { skip: !process.env.STMEM_PLAYWRIGHT_MODULE }, async () => {
const { webkit } = require(process.env.STMEM_PLAYWRIGHT_MODULE);
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-review-browser-"));
process.env.HOME = sandbox;
process.env.USERPROFILE = sandbox;
const { CONFIG_PATH, getMemoryContext } = require("../../../src/config");
const { MemoryStore } = require("../../../src/storage/memory-store");
const { MiningReviewStore } = require("../../../src/services/mining-review");
const { archiveFingerprint } = require("../../../src/services/mining-state");
const { startWebServer } = require("../../../src/web/server");


  let browser, server, store;
  try {
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
    const memoryId = "memory-a", date = "2026-01-02";
    fs.writeFileSync(CONFIG_PATH, JSON.stringify({ [memoryId]: { runtime: "codex", purpose: "coding", label: "Synthetic review" } }));
    const memoryDir = path.join(getMemoryContext(memoryId).root, "memory");
    store = new MemoryStore({ memoryDir, threadId: memoryId });
    store.insertMessages([{ timestamp: `${date}T08:00:00.000Z`, sourceDate: date, role: "user", text: "Plan a walk in the garden." }]);
    store.replaceDay(date, { feelings: [{ content: "Original formal summary", importance: 3 }], features: [] });
    const reviews = new MiningReviewStore({ memoryDir, threadId: memoryId });
    function seed(model) {
      return reviews.createCandidate({ date, profile: { id: model, model, label: model },
        archiveFingerprint: archiveFingerprint(store.listMessages({ date })),
        feelings: [{ content: `1月2日，下午四点。计划在花园散步，${model}。`, eventTime: `${date}T08:00:00.000Z`, importance: 3 }],
        features: [{ content: "喜欢花园", category: "preference", importance: 3 }],
      });
    }
    seed("Synthetic A"); seed("Synthetic B");
    server = await startWebServer({ port: 0 });
    const base = `http://127.0.0.1:${server.address().port}`;
    browser = await webkit.launch({ headless: true, ...(process.env.STMEM_WEBKIT_EXECUTABLE ? { executablePath: process.env.STMEM_WEBKIT_EXECUTABLE } : {}) });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("dialog", dialog => dialog.accept());
    await page.goto(`${base}/developer-modules/extended-mining-workbench/?threadId=${memoryId}`);
    await page.waitForFunction(() => document.querySelector("#library-meta").textContent.includes("Synthetic review"));
    await page.locator('[data-tab="candidates"]').click();
    await page.locator(".review-column").nth(1).waitFor();
    assert.equal(await page.locator("#save-review-mix").isDisabled(), true);
    const edited = '1月2日，下午四点。沿花园小路散步。<img src=x onerror="window.reviewXss=true">';
    await page.locator(".review-column").first().locator("textarea").first().fill(edited);
    await page.locator(".review-column").nth(1).locator('input[type="checkbox"]').nth(1).check();
    await page.locator("#refresh").click();
    await page.waitForFunction(text => [...document.querySelectorAll("[data-content]")].some(n => n.value === text), edited);
    assert.match(await page.locator("#review-selection-status").textContent(), /已选 2 条/);
    await page.locator("#save-review-mix").click();
    await page.waitForFunction(() => document.querySelector("#review-message").textContent.startsWith("新候选已生成"));
    assert.equal(store.listFeelings({ date })[0].content, "Original formal summary");
    assert.equal(await page.evaluate(() => Boolean(window.reviewXss)), false);
    await page.locator("#apply-candidate").click();
    await page.locator("#formal-view").waitFor({ state: "visible" });
    assert.equal(store.listFeelings({ date })[0].content, edited);
    assert.equal(store.listFeatures({ date })[0].content, "喜欢花园");
    assert.equal(reviews.list().some(c => c.status === "applied" && c.backup?.sha256), true);
    await page.locator('[data-tab="candidates"]').click();

    // Model generation failure must preserve other models and send the current rules.
    await page.locator(".model-panel summary").click();
    await page.locator('input[name="channel"][value="subagent"]').check();
    await page.locator("#cli-model").fill("synthetic-good");
    await page.locator("#add-review-model").click();
    await page.locator("#cli-model").fill("synthetic-fail");
    await page.locator("#add-review-model").click();
    const generated = [];
    await page.route("**/review-lab/api/batches", async route => {
      if (route.request().method() !== "POST") return route.continue();
      const body = route.request().postDataJSON();
      generated.push(body);
      assert.equal(body.threadId, memoryId);
      assert.deepEqual(body.dates, [date]);
      if (body.profile.model === "synthetic-fail") return route.fulfill({ status: 400, json: { error: "Synthetic model unavailable" } });
      seed("Generated synthetic model");
      return route.fulfill({ json: { batch: { id: "batch-synthetic" } } });
    });
    await page.route("**/review-lab/api/batches/batch-synthetic?*", route => route.fulfill({ json: { batch: { status: "completed", tasks: [{ status: "completed" }] } } }));
    await page.locator("#generate-review-models").click();
    await page.waitForFunction(() => document.querySelector("#review-generation-status").textContent.includes("1/2 个模型完成"));
    assert.equal(generated.length, 2);
    assert.match(await page.locator("#review-generation-status").textContent(), /Synthetic model unavailable/);
    assert.equal(await page.locator(".review-column").count(), 1);
    assert.match(await page.locator(".review-column h3").textContent(), /Generated synthetic model/);

    // A failed fusion leaves the intermediate hybrid and selected edits recoverable.
    await page.locator("#cli-model").fill("synthetic-good");
    if (await page.locator("#clear-review-selection").isEnabled()) await page.locator("#clear-review-selection").click();
    await page.locator(".review-column").first().locator('input[type="checkbox"]').first().check();
    await page.route("**/review-lab/api/fusion", route => route.fulfill({ json: { job: { id: "synthetic-fusion" } } }));
    await page.route("**/review-lab/api/preview-jobs/synthetic-fusion", route => route.fulfill({ json: { job: { status: "failed", error: "Synthetic fusion failed" } } }));
    await page.locator("#fuse-review-mix").click();
    await page.waitForFunction(() => document.querySelector("#review-message").textContent.includes("Synthetic fusion failed"));
    assert.equal(reviews.list().some(c => c.profile.id === "hybrid" && c.status === "review_pending"), true);
    assert.match(await page.locator("#review-selection-status").textContent(), /已选 1 条/);

    // A successful fusion uses the real planner/store with a synthetic writer.
    seed("Another synthetic model");
    await page.locator("#refresh").click();
    await page.locator(".review-column").nth(1).waitFor();
    for (const column of await page.locator(".review-column").all()) await column.locator('input[type="checkbox"]').first().check();
    const { fuseReviewCandidate, buildFusionPlan } = require("../../../src/services/review-fusion");
    const { reviewCandidateForWeb } = require("../../../src/web/server");
    let fused;
    await page.unroute("**/review-lab/api/fusion");
    await page.unroute("**/review-lab/api/preview-jobs/synthetic-fusion");
    await page.route("**/review-lab/api/fusion", async route => {
      const body = route.request().postDataJSON();
      const source = reviews.load(body.sourceCandidateId);
      const plan = buildFusionPlan(source, source.hybrid.parentCandidateIds.map(id => reviews.load(id)));
      fused = await fuseReviewCandidate({ reviews, sourceCandidateId: source.id, writerProfile: body.profile,
        generate: async () => Object.fromEntries(["feelings", "features"].map(kind => [kind, plan.groups[kind].map(group => ({
          groupId: group.id, memberIds: group.members.map(row => row.id), merge: true, content: group.members[0].content,
        }))])),
      });
      return route.fulfill({ json: { job: { id: "synthetic-fusion" } } });
    });
    await page.route("**/review-lab/api/preview-jobs/synthetic-fusion", route => route.fulfill({ json: { job: { status: "completed", candidate: reviewCandidateForWeb(fused) } } }));
    await page.locator("#fuse-review-mix").click();
    await page.waitForFunction(() => document.querySelector("#review-message").textContent.startsWith("新候选已生成"));
    assert.equal(fused.profile.id, "fusion");
    assert.equal(fused.feelings.length, 1);
    assert.equal(fused.fusion.stats.mergedGroups, 1);
    assert.equal(store.listFeelings({ date })[0].content, edited);

    // Stale sources are rejected by the real CLI without losing the user's draft.
    store.insertMessages([{ timestamp: `${date}T09:00:00.000Z`, sourceDate: date, role: "user", text: "The plan changed." }]);
    await page.locator("#save-review-mix").click();
    await page.waitForFunction(() => document.querySelector("#review-message").textContent.includes("失败"));
    assert.match(await page.locator("#review-selection-status").textContent(), /已选 2 条/);
    assert.equal(store.listFeelings({ date })[0].content, edited);

    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      assert.equal(overflow, false, `No page overflow at ${width}px`);
      if (process.env.STMEM_QA_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.STMEM_QA_SCREENSHOT_DIR, `stone-review-${width}.png`), fullPage: true });
    }
    assert.deepEqual(errors, []);
    console.log("Browser acceptance passed: real edit/mix/refresh/adopt/backup/stale rejection; synthetic model partial failure and fusion recovery; 1440/390/320px layouts; no script errors or HTML execution.");
  } finally {
    if (browser) await browser.close();
    if (server) await new Promise(resolve => server.close(resolve));
    if (store) store.close();
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
});
