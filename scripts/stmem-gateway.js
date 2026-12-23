#!/usr/bin/env node
const fs = require('node:fs');
const service = require('../src/services/gateway-memory');
function run(argv = process.argv.slice(3)) {
  const action = argv.shift(); let memoryId, batchFile, apply = false;
  while (argv.length) {
    const arg = argv.shift();
    if (arg === '--memory') memoryId = argv.shift();
    else if (arg === '--batch-file') batchFile = argv.shift();
    else if (arg === '--apply') apply = true;
    else throw new Error('Unknown gateway argument');
  }
  if (!memoryId) throw new Error('Gateway requires explicit --memory');
  const input = batchFile ? JSON.parse(fs.readFileSync(batchFile, 'utf8')) : {};
  if (action === 'status') return service.status(memoryId);
  if (action === 'preview') return service.memoryBlock(memoryId, input.settings || null);
  if (action === 'pack') return service.memoryBlock(memoryId, input.settings || null, { pack: true });
  if (action === 'export') return service.exportConversation(memoryId);
  if (action === 'replay') return service.replay(memoryId, input);
  if (!apply) throw new Error('Gateway writes require --apply');
  if (action === 'settings') return service.applySettings(memoryId, input);
  if (action === 'register') return service.register(memoryId, input);
  if (action === 'prepare') return service.prepare(memoryId, input);
  if (action === 'complete') return service.complete(memoryId, input);
  if (action === 'fail') return service.fail(memoryId, input);
  if (action === 'release') return service.release(memoryId, input);
  if (action === 'retry-pending') return service.retryPending(memoryId);
  if (action === 'sync') return service.syncTurns(memoryId,input);
  throw new Error('Unknown gateway action');
}
module.exports = { run };
