#!/usr/bin/env node
const { Registry } = require("./src/mcp/registry");
const core = require("./src/mcp/core");
const { startServer } = require("./src/mcp/server");
const { runPendingRebuilds } = require("./src/mcp/startup");
const restricted = process.env.STMEM_SEARCH_ONLY === "1" || process.env.STMEM_NOTEBOOK_STEWARD === "1";
if (!restricted && process.env.STMEM_SKIP_PENDING_REBUILDS !== "1") runPendingRebuilds();
const registry = new Registry();
registry.registerCore(core);
if (!restricted) require("./src/mcp/module-provider-loader").loadModuleProviders(registry);
if (process.env.STMEM_DSH_TOOL_POLICY === "1") {
  const { file, readPolicy } = require("./src/mcp/dsh-tool-policy");
  const listed = registry.list.bind(registry);
  const call = registry.call.bind(registry);
  registry.list = () => listed().filter(tool => readPolicy().includes(tool.name));
  registry.call = (name, args, options) => readPolicy().includes(name)
    ? call(name, args, options)
    : { content: [{ type: "text", text: "MCP_TOOL_DISABLED" }], isError: true };
  const transport = startServer(registry);
  require("node:fs").watchFile(file(), { interval: 1000 }, (current, previous) => {
    if (current.mtimeMs !== previous.mtimeMs) transport.notify?.("notifications/tools/list_changed");
  });
} else startServer(registry);
