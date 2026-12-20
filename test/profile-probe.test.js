"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { Readable } = require("node:stream");
const { probe, createProbe, PROBE_ERRORS } = require("../src/services/profile-probe");

const input = { id: "demo", baseUrl: "https://provider.example/v1" };
const secret = "synthetic-private-key";
const catalog = { data: [{ id: "vendor/model:free" }, { id: "vendor/model:free" }, { id: "abc[1m]" }, { id: secret }, { id: "unsafe ?" }] };
const answer = { choices: [{ message: { content: " 2\n" }, finish_reason: "stop" }] };
const v4 = { address: "8.8.8.8", family: 4 };
const v6 = { address: "2606:4700:4700::1111", family: 6 };
function fixture({ status = 200, data = catalog, headers = {}, chunks, hang = false, ...deps } = {}) {
  const calls = [];
  const run = createProbe({
    readConfig: () => ({ apiKeys: { demo: { ...input, key: secret }, deepseek: { key: secret } } }),
    lookup: async () => [v6, v4],
    request(options, respond) {
      const req = new EventEmitter();
      req.end = body => {
        calls.push({ options, body });
        if (hang) return;
        const stream = Readable.from(chunks || [Buffer.from(JSON.stringify(data))]);
        respond(Object.assign(stream, { statusCode: status, headers }));
      };
      return req;
    },
    ...deps,
  });
  return { run, calls };
}
function rejects(promise, code) {
  return assert.rejects(promise, error => {
    assert.equal(error.code, code);
    assert.equal(error.message, PROBE_ERRORS[code]);
    assert.equal(error.cause, undefined);
    assert.ok(!String(error.stack).includes(secret));
    return true;
  });
}

test("规范化地址复用已保存密钥，DNS 仅查一次，TLS 保留域名，模型列表过滤异常及回显", async () => {
  assert.equal(typeof probe, "function");
  let count = 0;
  const { run, calls } = fixture({ lookup: async (name, opts) => {
    count++; assert.equal(name, "provider.example"); assert.equal(opts.all, true); return [v6, v4];
  } });
  assert.deepEqual(await run("models", { ...input, baseUrl: "https://PROVIDER.example:443/v1/chat/completions/", key: "" }),
    { models: ["vendor/model:free", "abc[1m]"] });
  const [{ options, body }] = calls;
  assert.equal(body, undefined); assert.equal(options.hostname, "provider.example");
  assert.equal(options.method, "GET"); assert.equal(options.path, "/v1/models");
  assert.equal(options.agent, false); assert.equal(options.rejectUnauthorized, true);
  assert.equal(options.headers.Authorization, `Bearer ${secret}`);
  for (let i = 0; i < 2; i++) options.lookup(options.hostname, {}, (err, address, family) => {
    assert.ifError(err); assert.deepEqual({ address, family }, v4);
  });
  assert.equal(count, 1);
});

test("同名不同路径、域名、端口或不同编号均不继承密钥，显式新密钥优先", async () => {
  const { run, calls } = fixture();
  for (const change of [{ id: "another" }, { id: "constructor" }, { baseUrl: input.baseUrl + "/x" },
    { baseUrl: "https://provider.example:9443/v1" }, { baseUrl: "https://other.example/v1" }, { key: "bad\nkey" }]) {
    await rejects(run("models", { ...input, ...change }), "PROBE_KEY");
  }
  assert.equal(calls.length, 0);
  await run("models", { ...input, id: "other", key: "new-key" });
  assert.equal(calls[0].options.headers.Authorization, "Bearer new-key");
});

test("DeepSeek 官方地址及兼容完整地址，仅发送固定问题和去除上下文后缀的指定模型", async () => {
  for (const [profile, path] of [[{ id: "deepseek" }, "/chat/completions"],
    [{ ...input, baseUrl: input.baseUrl + "/chat/completions" }, "/v1/chat/completions"]]) {
    const { run, calls } = fixture({ data: answer });
    const model = "vendor/m:free";
    assert.deepEqual(await run("test", { ...profile, model: model + "[128K]", prompt: secret, messages: [secret] }), { ok: true, model });
    const [{ options, body }] = calls;
    assert.equal(options.method, "POST"); assert.equal(options.path, path);
    if (profile.id === "deepseek") assert.equal(options.hostname, "api.deepseek.com");
    assert.deepEqual(JSON.parse(body), { model, messages: [{ role: "user", content: "1+1=? Reply with the digit only." }], max_tokens: 32, stream: false,
      ...(profile.id === "deepseek" ? { thinking: { type: "disabled" } } : {}) });
  }
});

test("SSRF：拒绝非 HTTPS、含凭证地址、元数据、私网、混合 DNS、IPv6 映射及过渡地址", async () => {
  const { run, calls } = fixture();
  for (const baseUrl of ["http://provider.example", "https://key@provider.example", "https://provider.example/?key=x", "https://provider.example/#x", ""]) {
    await rejects(run("models", { ...input, baseUrl, key: secret }), "PROBE_URL");
  }
  for (const host of ["localhost", "metadata.google.internal", "127.1", "0x7f000001", "169.254.169.254", "100.100.100.200", "168.63.129.16", "192.168.0.5", "[::1]", "[::ffff:127.0.0.1]", "[64:ff9b::a00:1]", "[2002:7f00:1::]", "[fe80::1]", "[fd00::1]"]) {
    await rejects(run("models", { ...input, baseUrl: "https://" + host, key: secret }), "PROBE_BLOCKED");
  }
  assert.equal(calls.length, 0);
  const mixed = fixture({ lookup: async () => [v4, { address: "10.1.2.3", family: 4 }] });
  await rejects(mixed.run("models", input), "PROBE_BLOCKED"); assert.equal(mixed.calls.length, 0);
});

test("拒绝重定向和上游错误、无效回答，错误信息仅来自本地白名单", async () => {
  for (const [status, code] of [[302, "PROBE_REDIRECT"], [401, "PROBE_AUTH"], [403, "PROBE_AUTH"], [429, "PROBE_RATE"], [500, "PROBE_STATUS"]]) {
    const { run, calls } = fixture({ status, headers: { location: "https://other.example/" }, data: { error: secret } });
    await rejects(run("models", input), code); assert.equal(calls.length, 1);
  }
  for (const data of [null, { error: secret }, { choices: [{ message: { content: secret } }] }, { choices: [{ message: { content: "2" }, finish_reason: "length" }] }]) {
    await rejects(fixture({ data }).run("test", { ...input, model: "foo" }), "PROBE_RESPONSE");
  }
  await rejects(fixture({ chunks: [Buffer.from(secret)] }).run("models", input), "PROBE_RESPONSE");
  await rejects(fixture({ request: () => { throw Error(secret); } }).run("models", input), "PROBE_NETWORK");
  await rejects(fixture().run("test", input), "PROBE_INPUT");
});

test("声明长度和分块长度双限制，DNS 和请求共用硬超时，逾时后不再发送", async () => {
  await rejects(fixture({ headers: { "content-length": "999999" } }).run("models", input), "PROBE_SIZE");
  await rejects(fixture({ chunks: [Buffer.alloc(65536), Buffer.from("1")] }).run("test", { ...input, model: "foo" }), "PROBE_SIZE");
  const transport = fixture({ hang: true, timeoutMs: 10 });
  await rejects(transport.run("models", input), "PROBE_TIMEOUT"); assert.equal(transport.calls[0].options.signal.aborted, true);
  let resume;
  const dns = fixture({ lookup: () => new Promise(resolve => { resume = resolve; }), timeoutMs: 10 });
  await rejects(dns.run("models", input), "PROBE_TIMEOUT"); resume([v4]); await new Promise(resolve => setImmediate(resolve));
  assert.equal(dns.calls.length, 0);
});
