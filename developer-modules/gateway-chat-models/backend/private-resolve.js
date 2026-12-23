"use strict";

// Server-to-server read bridge. Deliberately absent from module.json commands:
// registered commands are also callable through the Web API and must never
// return provider credentials.
const { createModuleContext } = require("../../../src/services/developer-module-runtime");
const manifest = require("../module.json");
const { resolveSelected } = require("./store");

function resolveForGateway(memoryId) {
  if (!memoryId || typeof memoryId !== "string") throw new Error("memoryId required");
  return resolveSelected(createModuleContext(manifest, { memoryId }));
}

if (require.main === module) {
  try {
    const selected = resolveForGateway(process.argv[2]);
    process.stdout.write(JSON.stringify(selected || {}));
  } catch {
    // The caller only needs availability, not private local paths or errors.
    process.stderr.write("gateway model configuration unavailable\n");
    process.exitCode = 1;
  }
}

module.exports = { resolveForGateway };
