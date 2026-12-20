const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync, execFile } = require("node:child_process");
const cli = path.resolve(__dirname, "../bin/stmem");
const secret = "sk-synthetic-private-token";
const initial = { id: "demo", name: "合成服务", key: secret, baseUrl: "https://example.test/v1", models: ["a", "b"], model: "a", revision: null };
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-profile-"));
  const root = path.join(home, ".stone_memory");
  const env = { ...process.env, HOME: home, USERPROFILE: home, STMEM_DB_PATH: path.join(root, "stone-memory.db") };
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(home)), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(home).startsWith("stmem-profile-"));
    fs.rmSync(home, { recursive: true, force: true });
  });
  function run(args, fails = false) {
    const result = spawnSync(process.execPath, [cli, ...args], { env, encoding: "utf8" });
    assert.ok(!(result.stdout + result.stderr).includes(secret));
    if (fails) { assert.equal(result.status, 1); return result.stderr; }
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  let seq = 0;
  function args(action, input, flag = "--apply") {
    const file = path.join(home, `batch-${++seq}.json`);
    fs.writeFileSync(file, typeof input === "string" ? input : JSON.stringify(input), { mode: 0o600 });
    return ["api-profile", action, "--batch-file", file, flag];
  }
  const call = (action, input, flag) => run(args(action, input, flag));
  const reject = (action, input) => run(args(action, input), true);
  const list = () => run(["api-profile", "list"]);
  const create = label => run(["memory", "create", "--name", label]).memory.memoryId;
  const memory = id => JSON.parse(fs.readFileSync(path.join(root, "memories", id, "memory.json"), "utf8"));
  return { root, env, args, run, call, reject, list, create, memory };
}

test("资料校验零写；留空、改地址、换 ID、清除密钥明确区分", t => {
  const { list, root, call, reject, create } = fixture(t);
  assert.deepEqual(list(), { roles: ["miner"], profiles: [] });
  assert.equal(call("set", initial, "--validate").applied, false);
  assert.ok(!fs.existsSync(root));
  const { revision } = call("set", initial);
  assert.match(reject("set", initial), /变化/);
  const [saved] = list().profiles;
  assert.equal(saved.revision, revision);
  assert.equal(saved.name, initial.name);
  assert.deepEqual(saved.models, ["a", "b"]);
  assert.equal(saved.hasKey, true);
  const patch = { ...initial, key: "", revision, model: "b" };
  assert.match(reject("set", { ...patch, baseUrl: "https://other.test" }), /地址/);
  assert.match(reject("set", { ...patch, id: "new" }), /变化/);
  const next = call("set", patch);
  assert.equal(next.hasKey, true);
  assert.equal(next.model, "b");
  assert.equal(call("set", { ...patch, revision: next.revision, clearKey: true }).hasKey, false);
  const [cleared] = list().profiles;
  assert.match(reject("assign", { id: "demo", revision: cleared.revision, role: "miner", model: "b", memoryId: create("丙") }), /密钥/);
  assert.ok(call("delete", { id: "demo", revision: cleared.revision }).applied);
  assert.equal(list().profiles.length, 0);
});

test("双库分配仅修改 miner；共享范围变化使旧版本失效，解绑恢复 subagent", t => {
  const { list, call, reject, create, memory } = fixture(t);
  const a = create("甲"), b = create("乙"), before = memory(a);
  const { revision } = call("set", initial);
  const assignment = { id: initial.id, revision, memoryId: a, model: "a", role: "miner" };
  assert.match(reject("assign", { ...assignment, model: "b" }), /生效/);
  assert.match(reject("assign", { ...assignment, role: "dream" }), /仅支持/);
  assert.equal(call("assign", assignment, "--validate").applied, false);
  assert.deepEqual(memory(a), before);
  assert.deepEqual(call("assign", assignment), { applied: true, memoryId: a, id: "demo", model: "a" });
  const updated = memory(a);
  assert.deepEqual(updated, { ...before, updatedAt: updated.updatedAt, miner: { mode: "api", apiProfile: "demo" } });
  assert.match(reject("set", { ...initial, revision }), /变化/);
  call("assign", { ...assignment, memoryId: b, revision: list().profiles[0].revision });
  const [shared] = list().profiles;
  assert.deepEqual(shared.uses.map(u => u.memoryId).sort(), [a,b].sort());
  assert.match(reject("delete", { id: shared.id, revision: shared.revision }), /引用/);
  for (const memoryId of [a,b]) call("assign", { id: null, role: "miner", memoryId });
  assert.deepEqual(memory(a).miner, { mode: "subagent", apiProfile: null });
  assert.equal(list().profiles[0].uses.length, 0);
});

test("拒绝敏感地址、未知字段和损坏批次，保护停用引用", t => {
  const { list, reject, create, call, run, args } = fixture(t);
  reject("set", { ...initial, baseUrl: `https://test:${secret}@example.test` });
  reject("set", { ...initial, baseUrl: `https://example.test/?key=${secret}` });
  reject("set", { ...initial, [secret]: true });
  reject("set", { ...initial, baseUrl: `https://example.test/${secret}` });
  reject("set", { ...initial, name: secret });
  reject("set", { ...initial, model: "bad|model" });
  reject("set", `{"key":"${secret}"`);
  call("set", initial);
  const memoryId = create("甲");
  const file = args("set", { miner: { mode: "subagent", apiProfile: "demo" } })[3];
  run(["memory", "settings", "--memory", memoryId, "--batch-file", file, "--apply"]);
  const [row] = list().profiles;
  assert.equal(row.protectedCount, 1);
  assert.equal(row.uses.length, 0);
  assert.match(reject("delete", { id: row.id, revision: row.revision }), /引用/);
});

test("并发覆盖同一版本时仅一个成功", async t => {
  const { call, args, env } = fixture(t);
  const { revision } = call("set", initial);
  const writes = ["left", "right"].map(name => new Promise(resolve => {
    execFile(process.execPath, [cli, ...args("set", { ...initial, name, revision })], { env }, (error, stdout, stderr) => resolve({ error, stdout, stderr }));
  }));
  const results = await Promise.all(writes);
  assert.equal(results.filter(r => !r.error).length, 1);
  assert.match(results.find(r => r.error).stderr, /变化/);
});
