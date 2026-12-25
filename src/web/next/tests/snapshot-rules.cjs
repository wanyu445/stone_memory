'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');

const filename = join(__dirname, '../mock/rules.js');
const script = new vm.Script(readFileSync(filename, 'utf8'), {filename});
const keyFor = id => `fixture:rules:${id}`;

function fixture() {
  const base = {
    a: [
      {id:'legacy', title:'旧规则', text:'甲库正文', enabled:false},
      {id:'hidden.md', title:'受保护', text:'已隐藏', enabled:true, redacted:true},
    ],
    b: [{id:'legacy', title:'旧规则', text:'乙库正文', enabled:true}],
  };
  const data = new Map();
  const store = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
  };
  // 各实例只共享注入的底稿和存储，不共享脚本全局状态。
  function open() {
    const context = vm.createContext({structuredClone, TextEncoder, crypto:globalThis.crypto});
    vm.runInContext('globalThis.window = globalThis', context);
    script.runInContext(context);
    const create = vm.runInContext('createSnapshotRulePort', context);
    return create({readBase:async id => base[id], store, keyFor});
  }
  return {base, store, open};
}

async function list(port, id = 'a') {
  const snapshot = await port.list(id);
  assert.equal(typeof snapshot.version, 'string');
  assert.ok(snapshot.version.trim());
  assert.ok(Array.isArray(snapshot.rows));
  return snapshot;
}

function row(snapshot, id) {
  const matches = snapshot.rows.filter(item => item.id === id);
  assert.equal(matches.length, 1, `应恰有一条 ${id}`);
  return matches[0];
}

function write(port, snapshot, action, name, content, id = 'a') {
  return port.write(id, {action, name, content, version:snapshot.version});
}

test('同名原始 id 按库隔离，保留旧偏好，调用方改动不污染底稿或后续读取', async () => {
  const {open, base, store} = fixture();
  const original = structuredClone(base);
  const port = open();
  const a = await list(port);
  const b = await list(port, 'b');
  assert.equal(row(a, 'legacy').enabled, false);
  assert.equal(row(b, 'legacy').text, '乙库正文');
  Reflect.set(row(a, 'legacy'), 'text', '外部改动');
  Reflect.set(a.rows, 'length', 0);
  assert.equal(row(await list(port), 'legacy').text, '甲库正文');
  assert.equal(await write(port, a, 'update', 'legacy', '甲库新稿'), 'saved');
  assert.notEqual(store.getItem(keyFor('a')), null);
  assert.equal(await write(port, b, 'update', 'legacy', '乙库新稿', 'b'), 'saved');
  const saved = await list(open());
  assert.equal(row(saved, 'legacy').text, '甲库新稿');
  assert.equal(row(saved, 'legacy').enabled, false);
  assert.equal(row(await list(open(), 'b'), 'legacy').text, '乙库新稿');
  assert.deepEqual(base, original);
});

test('导入、修改、停启、删除均可重新打开核对，删除底稿项不修改底稿', async () => {
  const {open, base} = fixture();
  const original = structuredClone(base);
  let current = await list(open());
  async function save(action, name, content) {
    assert.equal(await write(open(), current, action, name, content), 'saved');
    const next = await list(open());
    assert.notEqual(next.version, current.version);
    current = next;
  }
  const name = 'new.md';
  await save('import', name, '初稿');
  assert.equal(row(current, name).text, '初稿');
  await save('update', name, '修订');
  assert.equal(row(current, name).text, '修订');
  await save('disable', name);
  assert.equal(row(current, name).enabled, false);
  await save('enable', name);
  assert.equal(row(current, name).enabled, true);
  assert.equal(row(current, name).text, '修订');
  await save('delete', name);
  assert.ok(!current.rows.some(item => item.id === name));
  await save('delete', 'legacy');
  assert.deepEqual(Array.from(current.rows, item => item.id), ['hidden.md']);
  assert.deepEqual(base, original);
});

test('另一实例已写入时旧版本不能覆盖新稿', async () => {
  const {open} = fixture();
  const first = open(), second = open();
  const stale = await list(first);
  assert.equal(await write(second, await list(second), 'update', 'legacy', '新稿'), 'saved');
  assert.equal(await write(first, stale, 'update', 'legacy', '过期稿'), 'conflict');
  assert.equal(row(await list(open()), 'legacy').text, '新稿');
});

test('底稿正文变化也使旧版本失效', async () => {
  const {open, base} = fixture();
  const port = open();
  const stale = await list(port);
  base.a[0].text = '新版快照';
  assert.equal(await write(port, stale, 'delete', 'legacy'), 'conflict');
  const fresh = await list(open());
  assert.notEqual(fresh.version, stale.version);
  assert.equal(row(fresh, 'legacy').text, '新版快照');
});

test('同名导入不得覆盖已有草稿', async () => {
  const {open} = fixture();
  const port = open();
  assert.equal(await write(port, await list(port), 'import', 'one.md', '原稿'), 'saved');
  assert.equal(await write(port, await list(port), 'import', 'one.md', '重名稿'), 'rejected');
  assert.equal(row(await list(open()), 'one.md').text, '原稿');
});

for (const action of ['update', 'delete']) {
  test(`脱敏规则禁止 ${action}`, async () => {
    const {open} = fixture();
    const port = open();
    const before = await list(port);
    assert.equal(row(before, 'hidden.md').redacted, true);
    const content = action === 'update' ? '替换正文' : undefined;
    assert.equal(await write(port, before, action, 'hidden.md', content), 'rejected');
    const after = row(await list(open()), 'hidden.md');
    assert.equal(after.redacted, true);
    assert.equal(after.text, '已隐藏');
  });
}

test('读取后存储损坏，不得报保存成功或覆盖损坏记录', async () => {
  const {open, store} = fixture();
  const port = open();
  const before = await list(port);
  store.setItem(keyFor('a'), '{broken');
  const outcome = await write(port, before, 'update', 'legacy', '尝试覆盖');
  assert.ok(['conflict', 'rejected'].includes(outcome));
  assert.equal(store.getItem(keyFor('a')), '{broken');
});

test('存储额度耗尽时拒绝写入，当前和新实例均无幽灵修改', async () => {
  const {open, store} = fixture();
  store.setItem = () => { throw new DOMException('配额不足', 'QuotaExceededError'); };
  const port = open();
  const before = await list(port);
  assert.equal(await write(port, before, 'update', 'legacy', '未保存'), 'rejected');
  for (const reader of [port, open()]) {
    assert.equal(row(await list(reader), 'legacy').text, '甲库正文');
  }
});
