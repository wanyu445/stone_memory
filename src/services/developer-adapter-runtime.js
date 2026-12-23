const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { getMemoryContext } = require('../config');
const ROOT = path.resolve(__dirname, '../../developer-adapters');
const ID = /^[a-z0-9][a-z0-9-]*$/u;
function inside(root, relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative) || path.win32.isAbsolute(relative)) throw new Error('Invalid adapter entry');
  const file = path.resolve(root, relative);
  if (path.relative(root, file).startsWith('..')) throw new Error('Adapter entry escapes directory');
  let current = file;
  while (current !== path.dirname(root)) {
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw new Error('Adapter symlinks are not supported');
    current = path.dirname(current);
  }
  return file;
}
function load(id) {
  if (!ID.test(id)) throw new Error('Invalid adapter ID');
  const dir = inside(ROOT, id);
  const manifest = JSON.parse(fs.readFileSync(inside(dir, 'adapter.json'), 'utf8'));
  if (manifest.id !== id || manifest.adapterVersion !== 1 || manifest.enabled === false) throw new Error('Adapter unavailable');
  return { dir, manifest };
}
function runCore(args, payload) {
  let directory;
  try {
    if (payload !== undefined) {
      directory = fs.mkdtempSync(path.join(os.tmpdir(), 'stmem-adapter-'));
      const file = path.join(directory, 'input.json');
      fs.writeFileSync(file, JSON.stringify(payload), { mode: 0o600 });
      args = [...args, '--batch-file', file];
    }
    const result = spawnSync(process.execPath, [path.resolve(__dirname, '../../bin/stmem'), ...args], {
      encoding:'utf8', timeout:65000, maxBuffer:32*1024*1024,
    });
    if (result.status !== 0 || result.error) {
      const safe=['字符预算不足以容纳启用规则和受保护锚点；请提高预算','记忆或设置已变化，请重新生成预览'];
      throw new Error(safe.find(message=>String(result.stderr).includes(message))||'正式命令未完成，请检查对应操作状态');
    }
    return JSON.parse(result.stdout);
  } finally { if (directory) fs.rmSync(directory, { recursive:true, force:true }); }
}
function context(id, memoryId) {
  const loaded = load(id);
  if (!memoryId) throw new Error('请选择记忆体');
  getMemoryContext(memoryId);
  const dataDir = inside(path.join(os.homedir(), '.stone_memory/developer-adapter-data'), memoryId+'/'+id);
  return { ...loaded, id, memoryId, dataDir, runCore, resolveDataPath:relative=>inside(dataDir,relative) };
}
async function command(id, action, memoryId, payload={}, apply=false) {
  if(!payload||typeof payload!=='object'||Array.isArray(payload))throw new Error('Invalid adapter payload');
  const ctx = context(id, memoryId);
  const entry = ctx.manifest.entry?.commands?.[action];
  if (!entry) throw new Error('Adapter command not registered');
  const implementation = require(inside(ctx.dir, entry));
  return implementation.run(ctx, { action, payload, apply });
}
module.exports = { ROOT, inside, load, context, command, runCore };
