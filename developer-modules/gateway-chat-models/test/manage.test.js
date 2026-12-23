"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../backend/commands/manage");
const { read, resolveSelected } = require("../backend/store");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gateway-chat-models-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { memoryId: "synthetic-memory", resolveDataPath: file => path.join(dir, file), dir };
}

function call(context, action, payload = {}) {
  return run(context, { action, payload });
}

test("provider, model, selection and deletion use one private per-memory file", async t => {
  const context = fixture(t);
  assert.deepEqual((await call(context, "list")).providers, []);
  assert.equal(fs.existsSync(path.join(context.dir, "settings.json")), false);

  let state = await call(context, "save-provider", { expectedRevision: 0,
    label: "Test Provider", baseUrl: "https://example.test/v1/", apiKey: "secret-in-test-only" });
  assert.equal(state.revision, 1);
  assert.equal(state.providers[0].baseUrl, "https://example.test/v1");
  assert.equal(JSON.stringify(state).includes("secret-in-test-only"), false);
  const providerId = state.providers[0].id;
  assert.equal(read(context).providers[0].apiKey, "secret-in-test-only");
  state = await call(context, "save-provider", { expectedRevision: 1, id: providerId,
    label: "Renamed Provider", baseUrl: "https://example.test/v1", apiKey: "" });
  assert.equal(read(context).providers[0].apiKey, "secret-in-test-only");

  await assert.rejects(call(context, "save-model", { expectedRevision: 0,
    providerId, code: "model-a" }), /刷新后重试/u);
  state = await call(context, "save-model", { expectedRevision: 2, providerId, code: "model-a" });
  const modelId = state.models[0].id;
  assert.equal(state.selectedModelId, null);
  state = await call(context, "select-model", { expectedRevision: 3, modelId });
  assert.equal(state.enabled, true);
  assert.deepEqual(resolveSelected(context), { modelId, model: "model-a", baseUrl: "https://example.test/v1", apiKey: "secret-in-test-only" });
  await assert.rejects(call(context, "delete-model", { expectedRevision: 4, modelId }), /先切换默认模型/u);
  await assert.rejects(call(context, "delete-provider", { expectedRevision: 4, providerId }), /先切换默认模型/u);

  state = await call(context, "save-model", { expectedRevision: 4, providerId, code: "model-b" });
  state = await call(context, "select-model", { expectedRevision: 5, modelId: state.models[1].id });
  state = await call(context, "delete-model", { expectedRevision: 6, modelId });
  assert.deepEqual(state.models.map(model => model.code), ["model-b"]);
  assert.equal(state.selectedModelId, state.models[0].id);
  state = await call(context, "clear-selection", { expectedRevision: 7 });
  assert.equal(state.enabled, false);
  assert.equal(resolveSelected(context), null);
  state = await call(context, "delete-provider", { expectedRevision: 8, providerId });
  assert.deepEqual(state.providers, []);
  assert.deepEqual(state.models, []);
});

test("model list and connection test contact only the saved provider with synthetic text", async t => {
  const context = fixture(t);
  let state = await call(context, "save-provider", { expectedRevision: 0,
    label: "API", baseUrl: "https://example.test/v1", apiKey: "test-key" });
  const providerId = state.providers[0].id;
  state = await call(context, "save-model", { expectedRevision: 1, providerId, code: "model-a" });
  const before = fs.readFileSync(path.join(context.dir, "settings.json"));
  const requests = [];
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith("/models")) return { ok: true, json: async () => ({ data: [{ id: "model-a" }, { id: "model-b" }] }) };
    return { ok: true, json: async () => ({ choices: [{ message: { content: "OK" } }] }) };
  };
  t.after(() => { global.fetch = originalFetch; });
  assert.deepEqual((await call(context, "fetch-models", { providerId })).models, ["model-a", "model-b"]);
  assert.equal((await call(context, "test-model", { modelId: state.models[0].id })).ok, true);
  assert.equal(requests[0].url, "https://example.test/v1/models");
  assert.equal(requests[1].url, "https://example.test/v1/chat/completions");
  assert.equal(JSON.parse(requests[1].options.body).messages[0].content, "Reply with OK.");
  assert.equal(requests[1].options.headers.Authorization, "Bearer test-key");
  assert.deepEqual(fs.readFileSync(path.join(context.dir, "settings.json")), before);
});

test("invalid URL and upstream failures do not expose credentials", async t => {
  const context = fixture(t);
  await assert.rejects(call(context, "save-provider", { expectedRevision: 0,
    label: "Bad", baseUrl: "http://remote.example/v1", apiKey: "private-secret" }), /HTTPS/u);
  let state = await call(context, "save-provider", { expectedRevision: 0,
    label: "API", baseUrl: "https://example.test/v1", apiKey: "private-secret" });
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: false, status: 401 });
  t.after(() => { global.fetch = originalFetch; });
  await assert.rejects(call(context, "fetch-models", { providerId: state.providers[0].id }),
    error => error.message === "供应商返回 HTTP 401" && !error.message.includes("private-secret"));
});

test("a malformed private settings file never echoes its contents", async t => {
  const context = fixture(t);
  fs.writeFileSync(path.join(context.dir, "settings.json"), '{"apiKey":"never-echo",');
  await assert.rejects(call(context, "list"), error =>
    error.message === "模型设置格式无效，请先检查备份" && !error.message.includes("never-echo"));
});
