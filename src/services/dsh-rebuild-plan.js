const crypto = require("crypto");
const path = require("path");
const { getCfg, getThreadDir } = require("../config");
const { listRules } = require("./rule-store");
const {
  buildMemoryBlocks, loadInjectableFeelings, loadRetainConfig, selectRebuildFeelings,
} = require("./thread-rebuilder");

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
  const retainFeelings = selection.selected.filter(feeling => retainMap[feeling.id]);
  const injectable = selection.selected.filter(feeling => !retainMap[feeling.id]);
  const memoryBlocks = buildMemoryBlocks(injectable, getCfg("user", memoryId, "用户"));
  const retainAnchorBlocks = buildMemoryBlocks(retainFeelings, getCfg("user", memoryId, "用户"));
  const rules = listRules(memoryId).filter(rule => rule.injected && rule.content.trim());
  const sections = [];
  for (const rule of rules) sections.push(`<!-- stmem-rule: ${rule.name} -->\n${rule.content.trim()}`);
  sections.push(...memoryBlocks.map(block => block.text));
  const content = sections.length
    ? `<stone_memory_rebuild>\n${sections.join("\n\n")}\n</stone_memory_rebuild>`
    : "";
  const blockers = retainFeelings.map(feeling => ({
    code: "retain_anchor_restore_required",
    feelingId: feeling.id,
    date: feeling.date || null,
    message: `原文锚点 ${feeling.id} 位于保留窗口之前，必须从完整历史恢复原角色消息`,
  }));
  return {
    memoryId, cutoffDate,
    summaryCandidates: preWindow.length,
    selectedSummaries: selection.selected.length,
    injectedFeelings: injectable.length,
    protectedSummaries: selection.protectedCount,
    protectedOverflow: selection.overflow,
    rules: rules.map(rule => rule.name),
    memoryBlockCount: memoryBlocks.length,
    retainAnchorCount: retainFeelings.length,
    retainAnchorContent: retainAnchorBlocks.map(block => block.text).join("\n\n"),
    blockers,
    content,
    contentFingerprint: crypto.createHash("sha256").update(content).digest("hex"),
    contentBytes: Buffer.byteLength(content),
  };
}

module.exports = { buildDshMemoryPlan };
