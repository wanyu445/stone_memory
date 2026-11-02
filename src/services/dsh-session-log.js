// Input is DSH's canonical logical export, never physical zstd storage rows.
function isDshHeader(row) {
  return row && Number.isInteger(row.version) && typeof row.id === "string"
    && typeof row.createdAt === "number" && typeof row.isSeeded === "boolean";
}

function readDshExport(rows) {
  const [header, ...events] = rows;
  if (!isDshHeader(header) || header.version !== 4) throw new Error("DSH 导入目前要求 v4 canonical logical export；请通过 DSH 导出，勿直接读取压缩文件");
  const records = [];
  for (const [index, event] of events.entries()) {
    if (event?.seq !== index || !Number.isSafeInteger(event.time) || event.time < 0 || typeof event.type !== "string" || !event.data) {
      throw new Error(`DSH 事件损坏或缺失：期望 seq ${index}`);
    }
    const timestamp = new Date(event.time).toISOString();
    const data = event.type === "assistant/message" ? event.data.message : event.data;
    const role = event.type === "user/message" ? "user" : event.type === "assistant/message" ? "assistant" : null;
    const source = data?.source;
    const replacement = event.surfaceOp && event.surfaceOp !== "append";
    const excludedReason = role === "user" && source?.kind !== "user" ? "dsh_injected_user_message"
      : source?.kind === "compact-checkpoint" ? "dsh_compaction_checkpoint"
      : source?.kind === "stone-memory" ? "dsh_stone_memory"
      : replacement ? "dsh_derived_replacement"
      : !role ? "dsh_internal_event" : null;
    const text = Array.isArray(data?.content) ? data.content.filter(block => block.type === "text").map(block => block.text || "").join("\n").trim() : "";
    records.push({
      raw: event,
      message: { timestamp, type: role || "system", text },
      excludedReason: excludedReason || (!text ? "dsh_nontext_message" : null),
    });
  }
  return { header, records };
}

module.exports = { isDshHeader, readDshExport };
