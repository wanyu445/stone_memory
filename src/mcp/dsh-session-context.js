const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function contextFile(sessionId) {
  if (!/^session-[a-z0-9-]+$/iu.test(sessionId)) throw new Error("INVALID_DSH_SESSION_ID");
  return path.join(process.env.DSH_HOME || path.join(os.homedir(), ".dsh"), "stone-context", `${sessionId}.json`);
}

function readContext(sessionId) {
  try { return JSON.parse(fs.readFileSync(contextFile(sessionId), "utf8")); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

function writeContext(value) {
  if (!value || typeof value !== "object" || !value.sessionId || !value.memoryId || !value.bindingId || typeof value.content !== "string") {
    throw new Error("INVALID_DSH_CONTEXT");
  }
  const target = contextFile(value.sessionId);
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  const temporary = `${target}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify({
      sessionId: value.sessionId, memoryId: value.memoryId, bindingId: value.bindingId,
      content: value.content,
    }), { mode: 0o600 });
    fs.renameSync(temporary, target);
  } finally {
    try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  return { sessionId: value.sessionId, memoryId: value.memoryId, bindingId: value.bindingId, contentBytes: Buffer.byteLength(value.content) };
}

function clearContext(sessionId) {
  try { fs.unlinkSync(contextFile(sessionId)); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  return { sessionId, cleared: true };
}

module.exports = { contextFile, readContext, writeContext, clearContext };
