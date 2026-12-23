"use strict";

const { randomUUID } = require("node:crypto");
const store = require("../store");

function payload(input) {
  const value = input.payload;
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value;
}

function revision(body) {
  const value = Number(body.expectedRevision);
  if (!Number.isInteger(value) || value < 0) throw new Error("缺少设置版本，请刷新后重试");
  return value;
}

function limitCode(raw) {
  const value = String(raw || "").trim();
  if (!value || value.length > 200 || /[\r\n\0]/u.test(value)) throw new Error("模型名无效");
  return value;
}

async function providerRequest(provider, suffix, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  const started = Date.now();
  try {
    const response = await fetch(`${provider.baseUrl}${suffix}`, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
      redirect: "error",
    });
    if (!response.ok) throw new Error(`供应商返回 HTTP ${response.status}`);
    const data = await response.json();
    return { data, elapsedMs: Date.now() - started };
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("连接超时，请检查供应商地址");
    if (/^供应商返回 HTTP /u.test(error.message)) throw error;
    throw new Error("无法连接供应商，请检查地址、网络和凭证");
  } finally {
    clearTimeout(timer);
  }
}

async function run(context, input) {
  if (!context.memoryId) throw new Error("请选择记忆体");
  const state = store.read(context);
  const body = payload(input);
  const action = input.action;
  if (action === "status" || action === "list") return store.publicState(state);

  if (action === "fetch-models") {
    const provider = store.requireProvider(state, String(body.providerId || ""));
    const { data } = await providerRequest(provider, "/models");
    const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
    const models = [...new Set(rows.map(row => typeof row === "string" ? row : row?.id)
      .filter(value => typeof value === "string" && value && value.length <= 200))].slice(0, 300);
    return { models };
  }
  if (action === "test-model") {
    const model = store.requireModel(state, String(body.modelId || ""));
    const provider = store.requireProvider(state, model.providerId);
    const { data, elapsedMs } = await providerRequest(provider, "/chat/completions", {
      model: model.code,
      stream: false,
      max_tokens: 16,
      messages: [{ role: "user", content: "Reply with OK." }],
    });
    const answer = data?.choices?.[0]?.message?.content;
    if (typeof answer !== "string" || !answer.trim()) throw new Error("供应商未返回文字答复");
    return { ok: true, elapsedMs };
  }

  const expected = revision(body);
  if (action === "save-provider") {
    const id = body.id ? String(body.id) : randomUUID();
    const existing = state.providers.find(row => row.id === id);
    if (body.id && !existing) throw new Error("供应商不存在，请刷新后重试");
    const apiKey = String(body.apiKey || "").trim() || existing?.apiKey || "";
    if (!apiKey || apiKey.length > 4096 || /[\r\n\0]/u.test(apiKey)) throw new Error("API Key 无效");
    const row = { id, label: store.cleanLabel(body.label, "供应商名称"),
      baseUrl: store.cleanBaseUrl(body.baseUrl), apiKey };
    if (existing && row.baseUrl !== existing.baseUrl && !String(body.apiKey || "").trim()) throw new Error("更换供应商地址时请重新填写 API Key");
    if (existing) Object.assign(existing, row);
    else state.providers.push(row);
  } else if (action === "delete-provider") {
    const id = String(body.providerId || "");
    store.requireProvider(state, id);
    if (state.models.some(model => model.providerId === id && model.id === state.selectedModelId)) {
      throw new Error("请先切换默认模型，再删除当前供应商");
    }
    state.providers = state.providers.filter(row => row.id !== id);
    state.models = state.models.filter(row => row.providerId !== id);
  } else if (action === "save-model") {
    const providerId = String(body.providerId || "");
    store.requireProvider(state, providerId);
    const id = body.id ? String(body.id) : randomUUID();
    const existing = state.models.find(row => row.id === id);
    if (body.id && !existing) throw new Error("模型不存在，请刷新后重试");
    const code = limitCode(body.code);
    if (state.models.some(row => row.id !== id && row.providerId === providerId && row.code === code)) {
      throw new Error("这个模型已经保存过了");
    }
    const row = { id, providerId, code, label: body.label ? store.cleanLabel(body.label, "模型名称") : code };
    if (existing && row.baseUrl !== existing.baseUrl && !String(body.apiKey || "").trim()) throw new Error("更换供应商地址时请重新填写 API Key");
    if (existing) Object.assign(existing, row);
    else state.models.push(row);
  } else if (action === "delete-model") {
    const id = String(body.modelId || "");
    store.requireModel(state, id);
    if (state.selectedModelId === id) throw new Error("请先切换默认模型，再删除当前模型");
    state.models = state.models.filter(row => row.id !== id);
  } else if (action === "select-model") {
    const model = store.requireModel(state, String(body.modelId || ""));
    store.requireProvider(state, model.providerId);
    state.selectedModelId = model.id;
  } else if (action === "clear-selection") {
    state.selectedModelId = null;
  } else {
    throw new Error("不支持的模型管理操作");
  }
  return store.publicState(store.write(context, state, expected));
}

module.exports = { run };
