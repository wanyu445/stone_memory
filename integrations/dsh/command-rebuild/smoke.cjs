// Run with the installed desktop Electron in Node mode. No user profile used.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = process.argv[2];
if (!root) throw new Error('Pass the installed app.asar/dsh/node_modules directory');
const { Context } = require(path.join(root, '@deepseek-ai/cordis'));
const { CommandRuntime } = require(path.join(root, '@deepseek-ai/dsh-commands'));
const { Session } = require(path.join(root, '@deepseek-ai/dsh-session'));

(async () => {
  const ctx = new Context();
  const commandsFiber = ctx.plugin(CommandRuntime);
  try {
    await commandsFiber.await();
    const plugin = await import(pathToFileURL(path.join(__dirname, 'index.js')).href);
    const fiber = ctx.plugin(plugin);
    await fiber.await();
    const session = Session.create('stone-smoke');
    const agent = {
      ctx, session,
      runMaintenance(task) { return task(new AbortController().signal); },
    };
    assert.ok(ctx.commands.list(agent).some(command => command.name === 'rebuild'));
    const command = ctx.commands.find(agent, 'rebuild');
    const result = await command.handler({ agent, rawInput: '', commandId: 'smoke-command', signal: new AbortController().signal });
    assert.equal(result.kind, 'error');
    assert.match(result.text, /尚未绑定|重建未执行/);
    await fiber.dispose();
    assert.equal(ctx.commands.find(agent, 'rebuild'), undefined);
    console.log('DSH_REAL_COMMAND_REGISTRY_OK');
  } finally { await commandsFiber.dispose(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
