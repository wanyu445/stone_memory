"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const SETTINGS_FILE = "settings.json";

function blank() {
  return { version: 1, revision: 0, providers: [], models: [], selectedModelId: null };
}

function read(context) {
  const file = context.resolveDataPath(SETTINGS_FILE);
  if (!fs.existsSync(file)) return blank();
  if (fs.lstatSync(file).isSymbolicLink()) throw new Error("模型设置文件不能是符号链接");
  let state;
  try { state = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { throw new Error("模型设置格式无效，请先检查备份"); }
  if (state.version !== 1 || !Array.isArray(state.providers) || !Array.isArray(state.models)) {
    throw new Error("模型设置格式无效，请先检查备份");
  }
  return state;
}

function write(context, state, expectedRevision) {
  if (!Number.isInteger(expectedRevision) || expectedRevision !== state.revision) {
    throw new Error("设置已在别处更新，请刷新后重试");
  }
  const file = context.resolveDataPath(SETTINGS_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) {
    throw new Error("模型设置文件不能是符号链接");
  }
  const next = { ...state, revision: state.revision + 1 };
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(next, null, 2), { encoding: "utf8", flag: "wx", mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
  return next;
}

function publicState(state) {
  return {
    revision: state.revision,
    visible: true,
    enabled: !!state.selectedModelId,
    selectedModelId: state.selectedModelId,
    providers: state.providers.map(({ id, label, baseUrl, apiKey }) => ({ id, label, baseUrl, hasApiKey: !!apiKey })),
    models: state.models.map(({ id, providerId, code, label }) => ({ id, providerId, code, label })),
  };
}

function cleanLabel(raw, name) {
  const value = String(raw || "").trim();
  if (!value || value.length > 100) throw new Error(`${name}长度应为 1 到 100 个字符`);
  return value;
}

function cleanBaseUrl(raw) {
  const text = String(raw || "").trim().replace(/\/+$/u, "");
  let parsed;
  try { parsed = new URL(text); } catch { throw new Error("Base URL 无效"); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if ((parsed.protocol !== "https:" && !(loopback && parsed.protocol === "http:")) ||
      parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("Base URL 必须是 HTTPS 地址（本机服务可用 HTTP）且不能包含账号、参数或片段");
  }
  return text;
}

function requireProvider(state, id) {
  const row = state.providers.find(provider => provider.id === id);
  if (!row) throw new Error("供应商不存在，请刷新后重试");
  return row;
}

function requireModel(state, id) {
  const row = state.models.find(model => model.id === id);
  if (!row) throw new Error("模型不存在，请刷新后重试");
  return row;
}

function resolveSelected(context) {
  const state = read(context);
  if (!state.selectedModelId) return null;
  const model = requireModel(state, state.selectedModelId);
  const provider = requireProvider(state, model.providerId);
  if (!provider.apiKey) throw new Error("当前供应商缺少 API Key");
  return { modelId: model.id, model: model.code, baseUrl: provider.baseUrl, apiKey: provider.apiKey };
}

module.exports = { read, write, publicState, cleanLabel, cleanBaseUrl, requireProvider, requireModel, resolveSelected };
