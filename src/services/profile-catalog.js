"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { CONFIG_PATH } = require("../config");
const { normalizeModelName } = require("../lib/model-name");
const { withFileLockSync } = require("../lib/file-lock");
const { listMemoryIds, legacyEntries, resolveMemoryIdentity } = require("./memory-identity");
const { updateMemorySettings } = require("./memory-setup");
const { saveConfig } = require("./thread-setup");

const root = path.dirname(CONFIG_PATH);
class ProfileError extends Error {}
function check(ok, message = "API 资料参数无效") {
  if (!ok) throw new ProfileError(message);
}
function object(value) { return value && typeof value === "object" && !Array.isArray(value); }
function only(input, fields) {
  check(object(input) && Object.keys(input).every(key => fields.includes(key)));
}
function identifier(value) {
  check(typeof value === "string" && /^[a-zA-Z0-9._:-]+$/.test(value) && ![".", ".."].includes(value) && !Object.hasOwn(Object.prototype, value), "编号无效");
  return value;
}
function text(value) {
  check(typeof value === "string" && !/[\x00-\x1f\x7f]/.test(value));
  return value.trim();
}
function checkPublicMetadata(value, config, extraKey) {
  const keys = [extraKey, ...Object.values(config.apiKeys || {}).map(row => row?.key)].filter(key => typeof key === "string" && key);
  function inspect(field) {
    if (field && typeof field === "object") return Object.values(field).forEach(inspect);
    if (typeof field !== "string") return;
    for (const key of keys) {
      // 防止密钥误填到公开字段或 URL 路径。短占位符只检查完整字段。
      check(field !== key && !(key.length >= 8 && (field.includes(key) || field.includes(encodeURIComponent(key)))), "公开资料包含敏感内容，请检查名称、地址和模型");
    }
  }
  inspect(value);
}
function endpoint(value, id) {
  const raw = text(value);
  if (!raw && id === "deepseek") return "https://api.deepseek.com";
  const url = /^https?:\/\/[^/]/i.test(raw) && URL.canParse(raw) && new URL(raw);
  check(url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !/[?#\\]/.test(raw), "Base URL 无效，不允许包含凭据、查询或片段");
  return url.href.replace(/\/+$/, "");
}
function read(file) {
  const stat = fs.lstatSync(file);
  check(stat.isFile(), "配置文件无效");
  const result = JSON.parse(fs.readFileSync(file, "utf8"));
  check(object(result), "配置格式错误");
  return result;
}
function configSnapshot() {
  let config;
  try { config = read(CONFIG_PATH); } catch (error) {
    if (error.code !== "ENOENT") throw error;
    config = {};
  }
  if (!Object.hasOwn(config, "apiKeys")) config.apiKeys = {};
  check(object(config.apiKeys), "API 配置格式错误");
  return config;
}

// 只把当前生效的矿工投影为可分配任务。旧布局、停用配置、其他用途的引用仍阻止删除。
function references(config) {
  const rows = new Map();
  const add = (id, memoryId, label, active, source) => {
    if (!id) return;
    if (!rows.has(id)) rows.set(id, { uses: [], protected: [] });
    const row = rows.get(id);
    if (active) row.uses.push({ memoryId, label: label || memoryId, role: "miner" });
    else row.protected.push([memoryId, source]);
  };
  const scan = (obj, memoryId, source, excluded) => {
    if (!obj || typeof obj !== "object") return;
    for (const [key, value] of Object.entries(obj)) {
      const field = `${source}.${key}`;
      if (field !== excluded && /^(?:apiProvider|apiProfile|profileId)$/i.test(key) && typeof value === "string") add(value, memoryId, null, false, field);
      if (typeof value === "object") scan(value, memoryId, field, excluded);
    }
  };
  const consumed = new Set();
  for (const memoryId of listMemoryIds(config).sort()) {
    identifier(memoryId);
    const context = resolveMemoryIdentity(config, root, memoryId);
    check(context.memoryId === memoryId, "记忆体编号不一致，无法确认引用");
    if (context.layout === "memory-v1") {
      const memory = read(path.join(context.root, "memory.json"));
      check(memory.memoryId === memoryId, "记忆体配置不一致");
      const miner = memory.miner || {};
      add(miner.apiProfile || (miner.mode === "api" ? "deepseek" : null), memoryId, memory.label, miner.mode === "api", "miner");
      scan(memory, memoryId, "memory", "memory.miner.apiProfile");
    } else {
      const entry = context.config;
      consumed.add(context.legacyKey);
      add(entry.apiProvider || (entry.minerMode === "api" ? "deepseek" : null), memoryId, entry.label, entry.minerMode === "api", "legacy");
    }
    scan(config.memories?.[memoryId], memoryId, "registry");
  }
  for (const [key, entry] of legacyEntries(config)) scan(entry, entry.memoryId || key, `legacy.${key}`, consumed.has(key) ? `legacy.${key}.apiProvider` : null);
  scan(config.runtimes, null, "runtimes");
  scan(config.web, null, "web");
  return rows;
}
function projected(config, id, refs) {
  if (!Object.hasOwn(config.apiKeys, id)) return null;
  const credential = config.apiKeys[id];
  check(object(credential), "API 资料损坏");
  const usage = refs.get(id) || { uses: [], protected: [] };
  const revision = createHash("sha256").update(JSON.stringify([id, credential, usage])).digest("hex");
  let baseUrl = "";
  try { baseUrl = endpoint(credential.baseUrl || "", id); } catch { /* 旧地址可能包含凭据，不回显 */ }
  const model = typeof credential.model === "string" ? credential.model : "";
  const models = [...new Set([...(Array.isArray(credential.models) ? credential.models : []), model].filter(v => typeof v === "string" && v))];
  const profile = { id, name: typeof credential.name === "string" && credential.name || id, baseUrl,
    hasKey: typeof credential.key === "string" && !!credential.key.trim(), model, models, revision,
    uses: usage.uses, protectedCount: usage.protected.length };
  checkPublicMetadata(profile, config);
  return profile;
}
function validate(input, config = configSnapshot()) {
  only(input, ["id", "name", "baseUrl", "key", "clearKey", "models", "model", "revision"]);
  const id = identifier(text(input.id));
  const old = Object.hasOwn(config.apiKeys || {}, id) ? config.apiKeys[id] : {};
  const modern = Object.hasOwn(input, "revision");
  check(modern || !["name", "models", "clearKey"].some(k => Object.hasOwn(input, k)), "缺少资料版本");
  const credential = { ...old };
  const baseUrl = endpoint(input.baseUrl === undefined || (!modern && !input.baseUrl) ? old.baseUrl || "" : input.baseUrl, id);
  if (input.baseUrl || old.baseUrl || id !== "deepseek") credential.baseUrl = baseUrl;
  const key = input.key === undefined ? "" : text(input.key);
  check(input.clearKey === undefined || typeof input.clearKey === "boolean");
  check(!(key && input.clearKey), "不能同时填写和清除密钥");
  if (input.clearKey) delete credential.key;
  else if (key) credential.key = key;
  else if (old.key) check(endpoint(old.baseUrl || "", id) === baseUrl, "地址已变化，请重新输入密钥或明确清除");
  check(modern || credential.key, "API profile 需要 API Key");
  credential.model = text(modern ? input.model : input.model || old.model || "");
  check(credential.model, "请填写上游实际模型名");
  if (input.name !== undefined) credential.name = text(input.name) || id;
  if (input.models !== undefined) {
    check(Array.isArray(input.models));
    credential.models = [...new Set(input.models.map(text).filter(Boolean))];
  }
  if (Array.isArray(credential.models) && !credential.models.includes(credential.model)) credential.models = [...credential.models, credential.model];
  if (modern) {
    check(id.length <= 128);
    for (const model of [credential.model, ...(credential.models || [])]) {
      try { normalizeModelName(model, { required: true }); } catch { throw new ProfileError("实际模型名无效"); }
    }
  }
  checkPublicMetadata([id, credential.name, baseUrl, credential.model, credential.models], config, credential.key);
  return { id, credential };
}

function execute(action, input, apply) {
  const config = configSnapshot();
  const refs = references(config);
  const project = id => projected(config, id, refs);
  if (action === "list") return { profiles: Object.keys(config.apiKeys).map(project), roles: ["miner"] };
  check(object(input));
  const reset = action === "assign" && input.id === null;
  const id = reset ? null : identifier(text(input.id));
  const current = reset ? null : project(id);
  if (!reset && (action !== "set" || Object.hasOwn(input, "revision"))) {
    check(input.revision === (current?.revision ?? null), "API 资料或引用已变化，请重新读取");
  }
  if (action === "assign") {
    only(input, ["memoryId", "role", "id", "revision", "model"]);
    check(input.role === "miner", "仅支持分配挖掘模型");
    const memoryId = identifier(input.memoryId);
    check(listMemoryIds(config).includes(memoryId), "记忆体不存在");
    if (!reset) {
      check(current?.hasKey && current.baseUrl, "请先配置有效地址和密钥");
      check(current.model && input.model === current.model, "请使用资料当前生效的模型");
    } else check(input.model == null || input.model === "", "取消分配不能指定模型");
    updateMemorySettings(memoryId, { miner: { mode: reset ? "subagent" : "api", apiProfile: id } }, { apply });
    return { applied: apply, memoryId, id, model: current?.model ?? null };
  }
  if (action === "delete") {
    only(input, ["id", "revision"]);
    check(current, "API 资料不存在");
    check(!refs.has(id), "API 资料仍被引用，不能删除");
    delete config.apiKeys[id];
    if (apply) saveConfig(config);
    return { valid: true, applied: apply, id };
  }
  check(action === "set");
  const { credential } = validate(input, config);
  config.apiKeys[id] = credential;
  const { model, hasKey, revision } = project(id);
  if (apply) saveConfig(config);
  return { valid: true, applied: apply, id, model, hasKey, revision };
}
function catalog(action, input, apply = false) {
  check(!fs.existsSync(root) || fs.lstatSync(root).isDirectory(), "配置目录无效");
  if (!apply || action === "list") return execute(action, input, false);
  const mask = process.umask(0o077);
  try { return withFileLockSync(path.join(root, ".api-profile.lock"), () => execute(action, input, true)); }
  finally { process.umask(mask); }
}
module.exports = { catalog, validate, ProfileError };
