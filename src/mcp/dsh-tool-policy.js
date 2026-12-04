const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { TOOLS } = require("./core/definitions");

const DEFAULT_TOOLS = [
  "stmem_memory_bind", "stmem_memory_status", "stmem_memory_search",
  "memory_keyword_search", "memory_archive_context",
];
const file = () => path.join(process.env.DSH_HOME || path.join(os.homedir(), ".dsh"), "stone-tools.json");
const known = new Set(TOOLS.map(tool => tool.name));

function readPolicy() {
  try {
    const value = JSON.parse(fs.readFileSync(file(), "utf8"));
    if (Array.isArray(value.allowedTools)) return [...new Set(value.allowedTools.filter(name => known.has(name)))];
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return DEFAULT_TOOLS.filter(name => known.has(name));
}

function writePolicy(names) {
  names = validatePolicy(names);
  const target = file();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify({ allowedTools: [...new Set(names)] }, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, target);
  } finally {
    try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  return readPolicy();
}

function validatePolicy(names) {
  if (!Array.isArray(names) || names.some(name => typeof name !== "string" || !known.has(name))) throw new Error("INVALID_TOOL_ALLOWLIST");
  return [...new Set(names)];
}

module.exports = { file, readPolicy, writePolicy, validatePolicy, known, DEFAULT_TOOLS };
