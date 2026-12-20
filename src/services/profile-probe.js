"use strict";

const dns = require("node:dns/promises");
const https = require("node:https");
const { BlockList, isIP } = require("node:net");
const { loadConfig } = require("../config");
const { normalizeModelName } = require("../lib/model-name");

const PROBE_ERRORS = Object.freeze({
  PROBE_INPUT: "请检查服务商编号和实际模型名",
  PROBE_URL: "请填写有效的 HTTPS 服务地址，不要包含凭证、查询参数或片段",
  PROBE_KEY: "缺少密钥，或服务商编号、地址已改变，请重新输入密钥",
  PROBE_BLOCKED: "服务地址不是允许访问的公网地址",
  PROBE_TIMEOUT: "连接测试超时，请稍后重试",
  PROBE_NETWORK: "无法安全连接服务商，请检查网络和证书",
  PROBE_REDIRECT: "不允许重定向，请直接填写服务商的最终地址",
  PROBE_AUTH: "服务商拒绝认证，请检查密钥和模型权限",
  PROBE_RATE: "服务商请求受限，请检查额度或稍后重试",
  PROBE_STATUS: "服务商请求失败，请检查接口地址和模型是否可用",
  PROBE_SIZE: "服务商响应过大",
  PROBE_RESPONSE: "服务商未返回有效的模型列表或测试答案",
});

class ProbeError extends Error {
  constructor(code) { super(PROBE_ERRORS[code]); this.code = code; }
}
function fail(code) { throw new ProbeError(code); }

// 使用保守的公网范围：排除特殊用途网段、云平台虚拟 IP、IPv6 过渡和文档地址。
const special = new BlockList();
for (const subnet of [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16",
  "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.31.196.0/24", "192.52.193.0/24",
  "192.88.99.0/24", "192.168.0.0/16", "192.175.48.0/24", "198.18.0.0/15", "198.51.100.0/24",
  "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4", "168.63.129.16/32",
  "2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20",
]) {
  const [ip, prefix] = subnet.split("/");
  special.addSubnet(ip, Number(prefix), isIP(ip) === 6 ? "ipv6" : "ipv4");
}
function publicAddress({ address, family }) {
  if (address.includes("%") || isIP(address) !== family) return false;
  if (family === 4) return !special.check(address);
  return family === 6 && /^[23][\da-f]{3}:/i.test(address) && !special.check(address, "ipv6");
}

function endpoint(id, value) {
  if (value != null && typeof value !== "string") fail("PROBE_URL");
  const raw = value?.trim() || (id === "deepseek" ? "https://api.deepseek.com" : "");
  if (!/^https:\/\/[^/]/i.test(raw) || raw.length > 2048 || /[\s\\?#@\x00-\x1f\x7f]/.test(raw)) fail("PROBE_URL");
  let url;
  try { url = new URL(raw); } catch { fail("PROBE_URL"); }
  if (url.username || url.password || url.port === "0" || url.hostname.endsWith(".")) fail("PROBE_URL");
  const path = url.pathname.replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
  return url.origin + path;
}

function modelName(value) {
  if (typeof value !== "string") return null;
  try { return normalizeModelName(value); } catch { return null; }
}

// 不使用 fetch 的自动重定向、环境代理或共享连接池。TLS 仍按原域名校验证书。
function exchange(request, options, body) {
  return new Promise((resolve, reject) => {
    const req = request(options, res => {
      const stop = code => { reject(new ProbeError(code)); res.destroy(); };
      res.on("error", reject);
      res.on("aborted", () => reject(new ProbeError("PROBE_NETWORK")));
      const status = res.statusCode;
      if (status >= 300 && status < 400) return stop("PROBE_REDIRECT");
      if (status === 401 || status === 403) return stop("PROBE_AUTH");
      if (status === 429) return stop("PROBE_RATE");
      if (status !== 200) return stop("PROBE_STATUS");
      const limit = body ? 64 * 1024 : 512 * 1024;
      if (Number(res.headers["content-length"]) > limit) return stop("PROBE_SIZE");
      const chunks = [];
      let bytes = 0;
      res.on("data", chunk => {
        bytes += chunk.length;
        if (bytes > limit) return stop("PROBE_SIZE");
        chunks.push(chunk);
      });
      res.on("end", () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
        catch { reject(new ProbeError("PROBE_RESPONSE")); }
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}

// 依赖只能由进程内组合入口注入，不从网络输入、配置或环境读取测试开关。
function createProbe({ readConfig = loadConfig, lookup = dns.lookup, request = https.request, timeoutMs = 15000 } = {}) {
  async function run(action, input, signal) {
    if (!["models", "test"].includes(action) || !input || typeof input.id !== "string" ||
        !input.id.trim() || input.id !== input.id.trim() || input.id.length > 128) fail("PROBE_INPUT");
    const { id } = input;
    const base = endpoint(id, input.baseUrl);
    const url = new URL(base + (action === "test" ? "/chat/completions" : "/models"));
    const hostname = url.hostname.replace(/^\[|\]$/g, "");
    if (!hostname.includes(".") && !isIP(hostname) || /\.(localhost|internal|local|lan|home|arpa)$/i.test(hostname)) fail("PROBE_BLOCKED");
    if (input.key != null && typeof input.key !== "string") fail("PROBE_KEY");
    let key = input.key?.trim();
    if (!key) {
      const keys = readConfig()?.apiKeys;
      const saved = keys && Object.hasOwn(keys, id) ? keys[id] : null;
      if (!saved || endpoint(id, saved.baseUrl) !== base || typeof saved.key !== "string") fail("PROBE_KEY");
      key = saved.key.trim();
    }
    if (!/^[\x21-\x7e]{1,4096}$/.test(key)) fail("PROBE_KEY");
    // 与 memory-miner 的实际调用一致，不将本地上下文长度标记传给上游。
    const model = action === "test" ? modelName(input.model)?.replace(/\[\d+[km]\]/i, "") : null;
    if (action === "test" && (!model || model.includes(key))) fail("PROBE_INPUT");
    const literal = isIP(hostname);
    const answers = literal ? [{ address: hostname, family: literal }] : await lookup(hostname, { all: true });
    if (!answers.length || !answers.every(publicAddress)) fail("PROBE_BLOCKED");
    const { address, family } = answers.find(row => row.family === 4) || answers[0];
    signal.throwIfAborted();
    const body = model ? JSON.stringify({
      model, messages: [{ role: "user", content: "1+1=? Reply with the digit only." }], stream: false,
      // 只向已知支持的上游发送专有选项，避免推理占满小额回答预算。
      ...(hostname === "api.deepseek.com" ? { thinking: { type: "disabled" } } : {}),
      ...(hostname === "api.openai.com" ? { max_completion_tokens: 32 } : { max_tokens: 32 }),
    }) : undefined;
    const data = await exchange(request, {
      hostname, port: Number(url.port) || 443, path: url.pathname, method: body ? "POST" : "GET",
      agent: false, rejectUnauthorized: true, family, autoSelectFamily: false, signal,
      lookup: (_name, _options, cb) => cb(null, address, family),
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    }, body);
    if (data?.error) fail("PROBE_RESPONSE");
    if (model) {
      const choice = data?.choices?.[0];
      if (typeof choice?.message?.content !== "string" || !/^2[.。]?$/.test(choice.message.content.trim()) ||
          choice.finish_reason && choice.finish_reason !== "stop") fail("PROBE_RESPONSE");
      return { ok: true, model };
    }
    if (!Array.isArray(data?.data)) fail("PROBE_RESPONSE");
    const models = new Set();
    for (const item of data.data) {
      const name = modelName(item?.id);
      if (name && !name.includes(key) && !/^sk-/i.test(name)) models.add(name);
    }
    if (!models.size && data.data.length) fail("PROBE_RESPONSE");
    return { models: [...models] };
  }
  return async function probe(action, input) {
    const controller = new AbortController();
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => { reject(new ProbeError("PROBE_TIMEOUT")); controller.abort(); }, timeoutMs);
    });
    try { return await Promise.race([run(action, input, controller.signal), deadline]); }
    catch (error) {
      if (error instanceof ProbeError) throw error;
      fail("PROBE_NETWORK");
    } finally { clearTimeout(timer); }
  };
}

module.exports = { probe: createProbe(), createProbe, PROBE_ERRORS };
