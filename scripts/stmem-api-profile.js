#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const { catalog, validate, ProfileError } = require("../src/services/profile-catalog");

function readBatch(args, action) {
  const i = args.indexOf("--batch-file");
  const file = i < 0 ? null : args[i + 1];
  if (!file) throw new ProfileError("请指定 --batch-file <json>");
  const stat = fs.lstatSync(file);
  if (!stat.isFile()) throw new ProfileError("请提供普通文件");
  const input = JSON.parse(fs.readFileSync(file, "utf8"));
  // 兼容原有四字段 set 调用；新协议一律要求私有文件。
  const legacy = action === "set" && input && Object.keys(input).every(k => ["id", "key", "model", "baseUrl"].includes(k));
  if (!legacy && process.platform !== "win32" && (stat.mode & 0o077)) throw new ProfileError("请使用权限 0600 的批次文件");
  return input;
}
async function run(args = process.argv.slice(3)) {
  const action = args[0];
  if (action === "list" && args.length === 1) return catalog(action);
  if (!["set", "assign", "delete", "models", "test"].includes(action)) throw new ProfileError("用法：stmem api-profile list|set|assign|delete|models|test");
  const input = readBatch(args, action);
  if (action === "models" || action === "test") {
    try { return await require("../src/services/profile-probe").probe(action, input); }
    catch (error) {
      throw new ProfileError(/^PROBE_[A-Z0-9_]{1,48}$/.test(error?.code) ? error.code : "PROBE_FAILED");
    }
  }
  const apply = args.includes("--apply");
  if (apply === args.includes("--validate")) throw new ProfileError("必须且只能选择 --validate 或 --apply");
  return catalog(action, input, apply);
}
run().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
  console.error(`[api-profile] error: ${error instanceof ProfileError ? error.message : "配置读取或操作失败，请检查目标及输入"}`);
  process.exitCode = 1;
});
module.exports = { validate, run };
