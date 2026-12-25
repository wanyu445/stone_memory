const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  aliasCompressionFeelings, buildApiCompressionPrompt, buildCompressionPrompt,
  validateCompressionResult, temporalPrefix,
} = require("../src/services/memory-compressor");
const { MemoryStore } = require("../src/storage/memory-store");
const { MemoryCompressor } = require("../src/services/memory-compressor");

test("compression prompt carries ids, content, dates, and historical importance", () => {
  const prompt = buildCompressionPrompt([{ id: "f1", source_date: "2026-06-01", importance: 4,
    category: "preference", compressionStyle: "secondary_core", content: "完整感受。" }]);
  assert.match(prompt, /"id": "f1"/);
  assert.match(prompt, /"sourceDate": "2026-06-01"/);
  assert.match(prompt, /"importance": 4/);
  assert.match(prompt, /完整感受/);
  assert.match(prompt, /secondary_core/);
  assert.match(prompt, /preference/);
});

test("API compression uses short aliases and a structured object contract", () => {
  const original = [
    { id: "018f-long-database-id-a", content: "6月1日，晚上九点。第一件事。" },
    { id: "018f-long-database-id-b", content: "6月2日，上午十点。第二件事。" },
  ];
  const aliases = aliasCompressionFeelings(original);
  assert.deepEqual(aliases.rows.map(row => row.id), ["item_1", "item_2"]);
  assert.equal(aliases.ids.get("item_1"), original[0].id);
  const prompt = buildApiCompressionPrompt(aliases.rows);
  assert.match(prompt, /"items"/);
  assert.match(prompt, /"id": "item_1"/);
  assert.doesNotMatch(prompt, /018f-long-database-id/);
});

test("secondary core allows a lighter 220-character coarse summary", () => {
  const prefix = "6月1日，晚上九点。";
  const summary = prefix + "观".repeat(160);
  assert.throws(() => validateCompressionResult(
    [{ id: "ordinary", content: `${prefix}她讨论存在主义的完整观点。` }],
    [{ id: "ordinary", coarseSummary: summary, coreTerms: ["存在主义"] }]), /长度/);
  assert.equal(validateCompressionResult(
    [{ id: "core", content: `${prefix}她讨论存在主义的完整观点。`, compressionStyle: "secondary_core" }],
    [{ id: "core", coarseSummary: summary, coreTerms: ["存在主义"] }])[0].coarseSummary, summary);
});

test("temporal prefix requires both the date and corresponding time", () => {
  assert.equal(temporalPrefix("6月1日，晚上九点。完整事件。"), "6月1日，晚上九点。");
  assert.equal(temporalPrefix("7月1日，12:21。完整事件。"), "7月1日，12:21。");
  assert.equal(temporalPrefix("6月1日，她做了一件事。"), null);
});

test("compression results must preserve every id and exact date-time prefix", () => {
  const feelings = [
    { id: "a", content: "6月1日，晚上九点。她记录了客观事实。" },
    { id: "b", content: "7月1日，12:21。她作出长期承诺。" },
  ];
  assert.deepEqual(validateCompressionResult(feelings, [
    { id: "b", coarseSummary: "7月1日，12:21。保留核心感受。", coreTerms: ["长期承诺"] },
    { id: "a", coarseSummary: "6月1日，晚上九点。客观事实。", coreTerms: ["客观事实"] },
  ]), [
    { id: "b", coarseSummary: "7月1日，12:21。保留核心感受。", coreTerms: ["长期承诺"] },
    { id: "a", coarseSummary: "6月1日，晚上九点。客观事实。", coreTerms: ["客观事实"] },
  ]);
  assert.throws(() => validateCompressionResult(feelings, [{ id: "a", coarseSummary: "6月1日，晚上九点。事实。" }]), /数量/);
  assert.throws(() => validateCompressionResult(
    [{ id: "a", content: "6月1日，晚上九点。完整事件。" }],
    [{ id: "a", coarseSummary: "6月1日，事实。", coreTerms: ["事实词"] }]), /日期时间前缀/);
});

test("applying compression preserves full content and switches injection to coarse", t => {
  const memoryDir = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-compressor-"));
  const store = new MemoryStore({ memoryDir, threadId: "thread" });
  t.after(() => { store.close(); fs.rmSync(memoryDir, { recursive: true, force: true }); });
  const now = new Date().toISOString();
  store.db.prepare(`INSERT INTO feelings
    (id,thread_id,source_date,event_time,order_key,content,importance,source,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run("f1", "thread", "2026-06-01", null, "1", "6月1日，完整叙事和感受。", 5, "auto", now, now);
  assert.equal(store.applyCoarseSummaries([{ id: "f1", coarseSummary: "6月1日，晚上九点。她作出长期承诺，我很安心。", coreTerms: ["长期承诺"] }]), 1);
  const row = store.listFeelings()[0];
  assert.equal(row.content, "6月1日，完整叙事和感受。");
  assert.equal(row.coarse_summary, "6月1日，晚上九点。她作出长期承诺，我很安心。");
  assert.equal(row.summary_mode, "coarse");
  assert.equal(row.coarse_terms, '["长期承诺"]');
});

test("compressor retries a whole batch when model output fails core term validation", async () => {
  const compressor = new MemoryCompressor({ threadId: "thread" });
  let attempts = 0;
  compressor._compressViaSubagent = () => {
    attempts++;
    return attempts === 1
      ? [{ id: "f1", coarseSummary: "6月1日，晚上九点。她想看小王子。", coreTerms: [] }]
      : [{ id: "f1", coarseSummary: "6月1日，晚上九点。她想看小王子。", coreTerms: ["小王子"] }];
  };
  const result = await compressor.compress([{ id: "f1", content: "6月1日，晚上九点。她说想看《小王子》。" }]);
  assert.equal(attempts, 2);
  assert.deepEqual(result[0].coreTerms, ["小王子"]);
});

test("compression rejects a plausible core term that was not copied from the original feeling", () => {
  const feelings = [{ id: "a", content: "6月1日，晚上九点。她命令我过来抱她。" }];
  assert.throws(() => validateCompressionResult(feelings, [{
    id: "a",
    coarseSummary: "6月1日，晚上九点。她让我抱她。",
    coreTerms: ["主动抱她"],
  }]), /逐字原词/);
  assert.equal(validateCompressionResult(feelings, [{
    id: "a",
    coarseSummary: "6月1日，晚上九点。她让我抱她。",
    coreTerms: ["抱她"],
  }])[0].coreTerms[0], "抱她");
});

test("API compression maps validated aliases back to database ids", async () => {
  const compressor = new MemoryCompressor({
    threadId: "thread",
    apiConfig: { apiKey: "test-only" },
  });
  compressor._compressViaApi = async prompt => {
    assert.match(prompt, /"id": "item_1"/);
    assert.doesNotMatch(prompt, /database-id/);
    return [{
      id: "item_1",
      coarseSummary: "6月1日，晚上九点。她想看小王子。",
      coreTerms: ["小王子"],
    }];
  };
  const result = await compressor.compress([{
    id: "database-id",
    content: "6月1日，晚上九点。她说想看《小王子》。",
  }]);
  assert.equal(result[0].id, "database-id");
});
