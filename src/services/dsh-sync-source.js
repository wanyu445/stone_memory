const crypto = require("crypto");
const fs = require("fs");
const { readImportSource } = require("./import-source");

function readState(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { return null; }
}

function eventHash(event) {
  return crypto.createHash("sha256").update(JSON.stringify(event)).digest("hex");
}

function validCursor(state, { sessionId, events }) {
  if (!state || state.version !== 1 || state.provider !== "dsh") return false;
  if (state.sessionId !== sessionId) return false;
  if (!Number.isSafeInteger(state.nextSeq) || state.nextSeq < 0 || state.nextSeq > events.length) return false;
  if (state.nextSeq === 0) return state.checkpoint === null;
  return state.checkpoint === eventHash(events[state.nextSeq - 1]);
}

/**
 * DSH transports a complete, replay-validated logical snapshot from the host.
 * Stone keeps a seq cursor and slices only the uncommitted suffix. If the
 * snapshot no longer has the committed prefix, the caller gets one full
 * idempotent reconciliation pass instead of silently trusting a stale cursor.
 */
function readDshSnapshotDelta(sourceFile, stateFile, expectedSessionId) {
  const source = readImportSource({ filePath: sourceFile });
  if (source.preview.format !== "dsh") throw new Error("DSH 实时同步只接受 canonical logical session snapshot");
  const sessionId = source.preview.sessionId;
  if (expectedSessionId && sessionId !== expectedSessionId) {
    throw new Error(`DSH 同步来源 session 不匹配：期望 ${expectedSessionId}，实际 ${sessionId}`);
  }
  const events = source.records.map(record => record.raw);
  const previous = readState(stateFile);
  const incremental = validCursor(previous, { sessionId, events });
  const start = incremental ? previous.nextSeq : 0;
  const records = source.records.slice(start);
  const nextSeq = events.length;
  return {
    records,
    mode: records.length ? (incremental ? "incremental" : "full") : "unchanged",
    sessionId,
    totalEvents: events.length,
    nextState: {
      version: 1,
      provider: "dsh",
      sessionId,
      nextSeq,
      checkpoint: nextSeq ? eventHash(events[nextSeq - 1]) : null,
      updatedAt: new Date().toISOString(),
    },
  };
}

module.exports = { readDshSnapshotDelta, eventHash };
