const crypto = require("crypto");
const path = require("path");
const { getCfg, getThreadDir } = require("../config");
const { listRules } = require("./rule-store");
const {
  buildFragmentWindows, buildMemoryBlocks, loadInjectableFeelings, loadRetainConfig,
  loadRetainResolutionContext, selectRebuildFeelings,
} = require("./thread-rebuilder");

function retainedOriginalBlock(date, entries) {
  const rows = entries.map(entry => JSON.stringify({
    timestamp: entry.timestamp,
    role: entry.type,
    text: entry.text,
  }));
  return `<stone_memory_retained_originals date=${JSON.stringify(date)}>
以下是 retainOriginal 锚点对应的原始角色消息。内容来自 Stone archive，保留原始角色、时间戳和文本；它们不是摘要。
${rows.join("\n")}
</stone_memory_retained_originals>`;
}

function messageKey(message) {
  return `${message.timestamp}\u0000${message.type}\u0000${message.text}`;
}

function buildDshMemoryPlan(memoryId, { cutoffDate, summaryLimit = 0, minImportance = 0 } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(String(cutoffDate || ""))) throw new Error("DSH host plan 缺少合法 cutoff 日期");
  const root = getThreadDir(memoryId);
  const memoryDir = path.join(root, "memory");
  const feelings = loadInjectableFeelings(memoryDir, memoryId, { quiet: true });
  const preWindow = feelings.filter(feeling => feeling.date && feeling.date < cutoffDate);
  const retainConfig = loadRetainConfig(path.join(memoryDir, "retain-config.json"));
  const retainMap = retainConfig.retain || {};
  const protectedIds = new Set([...Object.keys(retainMap), ...Object.keys(retainConfig.eventAnchors || {})]);
  const selection = selectRebuildFeelings(preWindow, { summaryLimit, minImportance, protectedIds });
  const retainContext = loadRetainResolutionContext(memoryDir, memoryId);
  const messages = retainContext.messages;
  const { retainFeelings, retainIds, fragmentWindows } = buildFragmentWindows(
    selection.selected, retainContext.feelings, messages, retainMap,
  );
  const retainedByDate = new Map();
  const restoredAnchorIds = new Set();
  const seenMessages = new Set();
  for (const window of fragmentWindows) {
    const rows = messages.filter(message => message.timestamp >= window.startUtc && message.timestamp < window.endUtc);
    if (rows.length) restoredAnchorIds.add(window.feeling.id);
    for (const row of rows) {
      const key = messageKey(row);
      if (seenMessages.has(key)) continue;
      seenMessages.add(key);
      const date = window.feeling.date;
      if (!retainedByDate.has(date)) retainedByDate.set(date, []);
      retainedByDate.get(date).push(row);
    }
  }
  for (const rows of retainedByDate.values()) rows.sort((left, right) => left.timestamp.localeCompare(right.timestamp));
  const injectable = selection.selected.filter(feeling => !retainIds.has(feeling.id));
  const rules = listRules(memoryId).filter(rule => rule.injected && rule.content.trim());
  const sections = [];
  for (const rule of rules) sections.push(`<!-- stmem-rule: ${rule.name} -->\n${rule.content.trim()}`);

  // Same selection as Claude/Codex: an anchored feeling is excluded from the
  // summary stream and replaced by its original archive messages at that date.
  const dates = [...new Set(selection.selected.map(feeling => feeling.date).filter(Boolean))].sort();
  let pendingFeelings = [];
  const flushFeelings = () => {
    if (!pendingFeelings.length) return;
    sections.push(...buildMemoryBlocks(pendingFeelings, getCfg("user", memoryId, "用户")).map(block => block.text));
    pendingFeelings = [];
  };
  for (const date of dates) {
    const originals = retainedByDate.get(date);
    if (originals?.length) {
      flushFeelings();
      sections.push(retainedOriginalBlock(date, originals));
    }
    pendingFeelings.push(...selection.selected.filter(feeling => feeling.date === date && !retainIds.has(feeling.id)));
  }
  flushFeelings();
  const content = sections.length
    ? `<stone_memory_rebuild>\n${sections.join("\n\n")}\n</stone_memory_rebuild>`
    : "";
  const blockers = retainFeelings.filter(feeling => !restoredAnchorIds.has(feeling.id)).map(feeling => ({
    code: "retain_anchor_restore_required",
    feelingId: feeling.id,
    date: feeling.date || null,
    message: `原文锚点 ${feeling.id} 位于保留窗口之前，但 Stone archive 中没有可恢复的原角色消息`,
  }));
  const retainedMessages = [...retainedByDate.values()].reduce((sum, rows) => sum + rows.length, 0);
  return {
    memoryId, cutoffDate,
    summaryCandidates: preWindow.length,
    selectedSummaries: selection.selected.length,
    injectedFeelings: injectable.length,
    protectedSummaries: selection.protectedCount,
    protectedOverflow: selection.overflow,
    rules: rules.map(rule => rule.name),
    memoryBlockCount: sections.filter(section => section.startsWith("<memory_context>")).length,
    retainAnchorCount: retainFeelings.length,
    retainedMessages,
    retainedDates: [...retainedByDate.keys()].sort(),
    blockers,
    content,
    contentFingerprint: crypto.createHash("sha256").update(content).digest("hex"),
    contentBytes: Buffer.byteLength(content),
  };
}

module.exports = { buildDshMemoryPlan };
