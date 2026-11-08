const fs = require("node:fs");
const { readPolicy, writePolicy, validatePolicy, known } = require("../src/mcp/dsh-tool-policy");
const { writeContext, clearContext } = require("../src/mcp/dsh-session-context");

function run(args = []) {
  if (args[0] === "context" && args[1] === "clear" && args.length === 3) {
    return console.log(JSON.stringify(clearContext(args[2])));
  }
  if (args[0] === "context" && args[1] === "set" && args.length === 2) {
    const input = fs.readFileSync(0, "utf8");
    if (Buffer.byteLength(input) > 4 * 1024 * 1024) throw new Error("DSH 上下文超过 4MB");
    return console.log(JSON.stringify(writeContext(JSON.parse(input))));
  }
  if (args[0] !== "tools" || args.some(arg => !["tools", "--validate", "--apply"].includes(arg))) {
    throw new Error("用法：stmem dsh tools [--validate|--apply]，更新时从 stdin 读取 {allowedTools: [...]}");
  }
  if (args.includes("--validate") && args.includes("--apply")) throw new Error("--validate 和 --apply 不能同时使用");
  const change = args.includes("--validate") || args.includes("--apply");
  if (!change) return console.log(JSON.stringify({ tools: [...known], allowedTools: readPolicy() }));
  const input = fs.readFileSync(0, "utf8");
  if (Buffer.byteLength(input) > 65536) throw new Error("DSH 工具配置超过 64KB");
  const payload = JSON.parse(input);
  const allowedTools = validatePolicy(payload?.allowedTools);
  console.log(JSON.stringify({ tools: [...known], allowedTools: args.includes("--apply") ? writePolicy(allowedTools) : allowedTools, applied: args.includes("--apply") }));
}

module.exports = { run };
