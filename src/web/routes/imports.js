"use strict";
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { safeFileName, readBody, json, error, readJson } = require("../http-io");
const { MAX_UPLOAD } = require("../paths");
const { readImportSource } = require("../../services/import-source");
const { previewRows } = require("../view-models");
const { runStmem } = require("../cli-client");
const { getMemoryContext } = require("../../config");
const { MemoryStore } = require("../../storage/memory-store");
const { NOT_HANDLED } = require("../route-result");

const TTL = 60 * 60 * 1000;
const previews = new Map();

// 外层先执行 Web 鉴权和同源校验。额外的页面随机值将免登录的本机客户端也分开。
function owner(req) {
  const key = req.headers["x-import-session"];
  if (!/^[0-9a-f]{32}$/.test(key || "")) return null;
  return crypto.createHash("sha256").update(JSON.stringify([
    req.headers.authorization || "", req.headers.cookie || "", key,
  ])).digest("hex");
}

function discard(item) {
  previews.delete(item.token);
  clearTimeout(item.timer);
  // 只清除本次 mkdtemp 创建的私有目录，不使用客户端文件名推导删除目标。
  if (path.dirname(item.dir) !== item.parent || !path.basename(item.dir).startsWith("stmem-web-import-")) return;
  try { fs.rmSync(item.dir, { recursive: true, force: true }); } catch { /* 文件已被占用时仍使凭据失效。 */ }
}

function lookup(req, memoryId, token) {
  const item = previews.get(token);
  if (!item || item.server !== req.socket.server || item.memoryId !== memoryId || item.owner !== owner(req)) return null;
  if (Date.now() >= item.expiresAt) { discard(item); return null; }
  return item;
}

function page(item, n) {
  return { token: item.token, filename: item.filename, ...item.source.preview, ...previewRows(item.source, n) };
}

async function upload(req, res, memoryId) {
  const session = owner(req);
  if (!session) return error(res, 422, "缺少导入会话");
  const filename = safeFileName(req.headers["x-file-name"]);
  if (!/\.(jsonl?|db|sqlite3?)$/i.test(filename)) return error(res, 422, "请上传 JSON、JSONL 或 SQLite 对话文件");
  const buffer = await readBody(req, MAX_UPLOAD);
  const parent = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(parent, "stmem-web-import-"));
  const item = { parent, dir, filename, filePath: path.join(dir, filename), token: crypto.randomUUID(),
    owner: session, server: req.socket.server, memoryId };
  try {
    fs.writeFileSync(item.filePath, buffer, { mode: 0o600, flag: "wx" });
    item.source = readImportSource({ filePath: item.filePath });
    item.expiresAt = Date.now() + TTL;
    item.timer = setTimeout(() => discard(item), TTL).unref();
    previews.set(item.token, item);
    return json(res, 200, page(item, 1));
  } catch {
    discard(item);
    return error(res, 422, "无法识别此对话文件");
  }
}

function cli(memoryId, ...args) {
  return JSON.parse(runStmem(["import", "--memory", memoryId, ...args, "--json"]));
}

function inventory(memoryId, root) {
  const batches = cli(memoryId, "--list").batches.map(({ sourcePath, ...row }) => row);
  const store = new MemoryStore({ memoryDir: path.join(root, "memory"), threadId: memoryId, readonly: true });
  try {
    if (!store.db) return { messages: 0, dates: 0, firstDate: null, lastDate: null, sources: [], batches };
    const totals = store.db.prepare(`SELECT COUNT(*) messages, COUNT(DISTINCT source_date) dates,
      MIN(source_date) firstDate, MAX(source_date) lastDate FROM messages WHERE thread_id=?`).get(memoryId);
    const sources = store.db.prepare(`SELECT COALESCE(source,'unknown') source, COUNT(*) messages,
      MIN(source_date) firstDate, MAX(source_date) lastDate, MAX(created_at) lastImportedAt
      FROM messages WHERE thread_id=? GROUP BY COALESCE(source,'unknown') ORDER BY messages DESC,source`).all(memoryId);
    return { ...totals, sources, batches };
  } finally { store.close(); }
}

async function apply(req, res, memoryId) {
  const tokens = (await readJson(req))?.importTokens;
  if (!Array.isArray(tokens) || !tokens.length || new Set(tokens).size !== tokens.length) {
    return error(res, 422, "请核对导入文件");
  }
  // 收完请求体再整组检查，同步认领所有凭据；以下不跨 await，其他请求不能重复认领。
  const items = tokens.map(token => lookup(req, memoryId, token));
  if (items.some(item => !item)) return error(res, 410, "预览已失效，请重新上传");
  for (const item of items) previews.delete(item.token);
  const result = { imported: 0, fullBacked: 0, files: 0, batches: [], fileResults: [] };
  let stopped = false;
  for (const item of items) {
    try {
      if (stopped) { result.fileResults.push({ status: "not_submitted" }); continue; }
      const applied = cli(memoryId, "--source", item.filePath, "--apply");
      if (applied.failed || applied.results?.length !== 1 || !applied.results[0]?.batchId) throw Error();
      const batch = applied.results[0];
      result.imported += applied.imported;
      result.fullBacked += applied.fullBacked;
      result.files++;
      result.batches.push(batch);
      result.fileResults.push({ status: "applied", batch });
    } catch {
      // CLI 中断时可能已经提交：保留之前的逐文件回执，停止后续写入，不重试。
      result.fileResults.push({ status: "unknown" });
      stopped = true;
    } finally { discard(item); }
  }
  return json(res, stopped ? 207 : 200, result);
}

async function handleImports(req, res, url) {
  const match = url.pathname.match(/^\/api\/(?:libraries|memories)\/([^/]+)\/imports(?:\/(preview|page)|\/([^/]+)\/(reimport|revert))?$/);
  if (!match) return NOT_HANDLED;
  res.setHeader("Cache-Control", "no-store");
  let context;
  try { context = getMemoryContext(decodeURIComponent(match[1])); }
  catch { return error(res, 404, "记忆体不存在"); }
  const { memoryId, root } = context;
  const [, , action, batch, operation] = match;
  if (action === "preview" && req.method === "POST") return upload(req, res, memoryId);
  if (action === "page" && req.method === "GET") {
    const item = lookup(req, memoryId, req.headers["x-import-token"]);
    return item ? json(res, 200, page(item, url.searchParams.get("page"))) : error(res, 410, "预览已失效，请重新上传");
  }
  if (!action && !operation) {
    if (req.method === "GET") return json(res, 200, inventory(memoryId, root));
    if (req.method === "POST") return apply(req, res, memoryId);
  }
  if (operation && req.method === "POST") {
    if (!/^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(batch)) return error(res, 422, "批次无效");
    if (operation === "reimport") return json(res, 200, cli(memoryId, "--reimport", batch, "--apply"));
    const commit = (await readJson(req))?.apply === true;
    if (!commit) return json(res, 200, cli(memoryId, "--revert", batch));
    try { return json(res, 200, cli(memoryId, "--revert", batch, "--apply")); }
    catch (cause) {
      const check = cli(memoryId, "--revert", batch);
      if (check.protectedDates?.length && check.status === "applied") return error(res, 409, "保护日期已变化，请重新预览");
      throw cause;
    }
  }
  return NOT_HANDLED;
}

module.exports = { handleImports };
