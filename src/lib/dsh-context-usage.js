function latestDshContextUsage(snapshot) {
  const events = Array.isArray(snapshot?.events) ? snapshot.events : [];
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const row = events[index];
    if (row?.type !== "assistant/message") continue;
    const usage = row.data?.usage;
    if (!usage || typeof usage !== "object") continue;
    const values = [usage.inputTokens, usage.cacheReadTokens, usage.cacheWriteTokens]
      .map(Number).filter(Number.isFinite);
    if (!values.length) continue;
    const time = Number(row.time);
    return {
      usedTokens: values.reduce((sum, value) => sum + value, 0),
      detectedMaxTokens: null,
      observedAt: Number.isFinite(time) && time > 0 ? new Date(time).toISOString() : null,
      source: "dsh_assistant_usage",
    };
  }
  return null;
}

module.exports = { latestDshContextUsage };
